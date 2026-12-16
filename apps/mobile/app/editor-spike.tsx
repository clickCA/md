import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard, Pressable, Text, useColorScheme, View } from "react-native";

import { useRouter } from "expo-router";
import { ChevronLeft, Save } from "lucide-react-native";
import { vars } from "nativewind";

import VaultFfiModule from "../modules/vault-ffi/src/VaultFfiModule";
import { benchNote, benchNoteLabel, type BenchNoteId } from "../src/editor/bench";
import type { EditorSelection } from "../src/editor/Editor.types";
import { formatSummary, overBudgetCount } from "../src/editor/measure";
import { NativeEditor } from "../src/editor/NativeEditor";
import { parseSpansJson, type SyntaxSpanJson } from "../src/editor/spans";
import { StyledPreview } from "../src/editor/StyledPreview";
import { WebEditor } from "../src/editor/WebEditor";
import { themeForScheme, themeVars, type ColorScheme } from "../src/theme/theme";

/**
 * Dev-only editor-feel spike route (#130) — not product UI (#155
 * builds the real editor behind the same interface). Both
 * prototypes load the same bench notes (src/editor/bench.ts):
 * (a) isolated CodeMirror WebView (`WebEditor`) inside this native
 * screen, (b) native multiline TextInput (`NativeEditor`) with a
 * styled preview fed by `md_parse_spans` through vault-ffi.
 * Measurements (time-to-open, keystroke handler→frame, spans
 * round-trip, scrolls, keyboard height, back behaviour) log to
 * logcat as `[editor-spike] …` and land in the ADR.
 */

type Mode = "native" | "web";

const SPAN_MEASURE_ROUNDS = 5;

export default function EditorSpike() {
  const router = useRouter();
  const scheme: ColorScheme | null = useColorScheme();
  const theme = themeForScheme(scheme);
  const dark = scheme === "dark";

  const mountRef = useRef(performance.now());
  const [mode, setMode] = useState<Mode>("native");
  const [noteId, setNoteId] = useState<BenchNoteId>("small");
  const [value, setValue] = useState(() => benchNote("small"));
  const [base, setBase] = useState(() => benchNote("small"));
  const [selection, setSelection] = useState<EditorSelection>({ start: 0, end: 0 });
  const [samples, setSamples] = useState<number[]>([]);
  const [openMs, setOpenMs] = useState<number | null>(null);
  const [webError, setWebError] = useState<string | null>(null);
  const [spans, setSpans] = useState<SyntaxSpanJson[] | null>(null);
  const [spanMs, setSpanMs] = useState<number | null>(null);
  const [kbdHeight, setKbdHeight] = useState(0);
  const [mountNonce, setMountNonce] = useState(0);
  const [lines, setLines] = useState<string[]>([]);

  const log = useCallback((line: string) => {
    console.log(`[editor-spike] ${line}`);
    setLines((previous) => [line, ...previous].slice(0, 6));
  }, []);

  const stateRef = useRef({ value, base });
  useEffect(() => {
    stateRef.current = { value, base };
  });

  const spanTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchSpans = useCallback(
    (text: string) => {
      if (spanTimerRef.current) clearTimeout(spanTimerRef.current);
      spanTimerRef.current = setTimeout(() => {
        void (async () => {
          try {
            const started = performance.now();
            const json = await VaultFfiModule.mdParseSpans(text);
            const elapsed = Math.round(performance.now() - started);
            setSpans(parseSpansJson(json));
            setSpanMs(elapsed);
            log(`mdParseSpans ${text.length} chars in ${elapsed}ms`);
          } catch (error) {
            log(`mdParseSpans FAILED ${error instanceof Error ? error.message : String(error)}`);
          }
        })();
      }, 300);
    },
    [log],
  );

  const handleChange = useCallback(
    (next: string, sel: EditorSelection) => {
      const started = performance.now();
      setValue(next);
      setSelection(sel);
      if (mode === "native" && noteId === "small") fetchSpans(next);
      requestAnimationFrame(() => {
        const ms = Math.round((performance.now() - started) * 10) / 10;
        setSamples((previous) => [...previous.slice(-199), ms]);
        console.log(
          `[editor-spike] keystroke ${mode} handler->frame ${ms}ms chars=${next.length} sel=${sel.start},${sel.end}`,
        );
      });
    },
    [fetchSpans, mode, noteId],
  );

  const handleSave = useCallback(
    async (saved: string, savedBase: string) => {
      log(
        `save chars=${saved.length} baseChars=${savedBase.length} ` +
          `stale=${savedBase !== saved ? "base-is-load-snapshot" : "clean"}`,
      );
      setBase(saved);
    },
    [log],
  );

  const loadNote = useCallback(
    (nextNote: BenchNoteId, nextMode: Mode) => {
      const text = benchNote(nextNote);
      mountRef.current = performance.now();
      setMode(nextMode);
      setNoteId(nextNote);
      setValue(text);
      setBase(text);
      setSelection({ start: 0, end: 0 });
      setSamples([]);
      setOpenMs(null);
      setWebError(null);
      setSpans(null);
      setSpanMs(null);
      setMountNonce((nonce) => nonce + 1);
      log(
        `open ${nextMode} ${benchNoteLabel(nextNote)} chars=${text.length} ` +
          `lines=${text.split("\n").length}`,
      );
      if (nextMode === "native" && nextNote === "small") fetchSpans(text);
    },
    [fetchSpans, log],
  );

  const measureSpans = useCallback(async () => {
    for (const id of ["small", "large"] as const) {
      const text = benchNote(id);
      const samplesMs: number[] = [];
      for (let round = 0; round < SPAN_MEASURE_ROUNDS; round++) {
        const started = performance.now();
        await VaultFfiModule.mdParseSpans(text);
        samplesMs.push(Math.round(performance.now() - started));
      }
      log(
        `measure mdParseSpans ${id} (${text.length} chars) ` +
          formatSummary(`x${SPAN_MEASURE_ROUNDS}`, samplesMs),
      );
    }
  }, [log]);

  // Keyboard resize + system back interplay (measured, not assumed).
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      setKbdHeight(event.endCoordinates.height);
      log(`keyboardDidShow height=${event.endCoordinates.height}`);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      setKbdHeight(0);
      log("keyboardDidHide");
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [log]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const { value: current, base: currentBase } = stateRef.current;
      if (current !== currentBase) {
        log("back pressed with unsaved changes — saving, then popping");
        void handleSave(current, currentBase);
      } else {
        log("back pressed clean — popping");
      }
      return false;
    });
    return () => subscription.remove();
  }, [handleSave, log]);

  useEffect(() => {
    log(`mount js=${Math.round(performance.now())}ms`);
    // Mount-once spike log.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onFirstLayout = useCallback(() => {
    const ms = Math.round(performance.now() - mountRef.current);
    setOpenMs((previous) => previous ?? ms);
    log(`native first-layout open=${ms}ms`);
  }, [log]);

  const onWebReady = useCallback(
    (webViewT: number) => {
      const ms = Math.round(performance.now() - mountRef.current);
      setOpenMs(ms);
      log(`webview cm-ready open=${ms}ms webViewPerformanceNow=${Math.round(webViewT)}ms`);
    },
    [log],
  );

  return (
    <View style={[{ flex: 1 }, vars(themeVars(scheme))]} className="bg-background">
      {/* Native header — stays native in both variants. */}
      <View className="flex-row items-center border-b border-border bg-panel px-3 pb-2 pt-12">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
          style={({ pressed }) => [
            { borderRadius: 24 },
            pressed && { backgroundColor: theme.accent },
          ]}
          onPress={() => router.back()}
          className="p-2"
        >
          <ChevronLeft color={theme.foreground} size={24} />
        </Pressable>
        <Text className="ml-1 flex-1 text-lg font-semibold text-foreground" numberOfLines={1}>
          Editor-feel spike
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save"
          android_ripple={{ color: theme.border, borderless: true, radius: 24 }}
          style={({ pressed }) => [
            { borderRadius: 24 },
            pressed && { backgroundColor: theme.accent },
          ]}
          onPress={() => void handleSave(value, base)}
          className="p-2"
        >
          <Save color={theme.foreground} size={22} />
        </Pressable>
      </View>

      {/* Variant + note switches (same notes in both, per the issue). */}
      <View className="flex-row flex-wrap gap-2 border-b border-border px-3 py-2">
        <SpikeToggle
          label="(b) Native TextInput"
          active={mode === "native"}
          onPress={() => loadNote(noteId, "native")}
        />
        <SpikeToggle
          label="(a) WebView CodeMirror"
          active={mode === "web"}
          onPress={() => loadNote(noteId, "web")}
        />
        <SpikeToggle
          label="Small note"
          active={noteId === "small"}
          onPress={() => loadNote("small", mode)}
        />
        <SpikeToggle
          label="10k-line note"
          active={noteId === "large"}
          onPress={() => loadNote("large", mode)}
        />
        <SpikeToggle label="Measure spans ×5" active={false} onPress={() => void measureSpans()} />
      </View>

      <Text className="border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
        {mode} · {benchNoteLabel(noteId)} · chars {value.length} · sel {selection.start}-
        {selection.end} · open {openMs === null ? "…" : `${openMs}ms`}
        {"\n"}
        {formatSummary("keystroke→frame", samples)} · &gt;1 frame: {overBudgetCount(samples)}/
        {samples.length} · kbd {kbdHeight} · spans {spanMs === null ? "…" : `${spanMs}ms`}
        {webError ? `\nwebview error: ${webError}` : ""}
      </Text>

      <View style={{ flex: 1 }}>
        {mode === "native" ? (
          <>
            <View style={{ flex: noteId === "small" ? 1 : 1 }}>
              <NativeEditor
                autoFocus={false}
                onChange={handleChange}
                onFirstLayoutSpike={onFirstLayout}
                onSave={handleSave}
                onSelectionChange={setSelection}
                selection={selection}
                value={value}
              />
            </View>
            {noteId === "small" ? (
              <View style={{ flex: 1 }} className="border-t border-border">
                <Text className="px-3 pt-2 text-xs text-muted-foreground">
                  styled preview (md_parse_spans → RN Text)
                </Text>
                <StyledPreview spans={spans} text={value} />
              </View>
            ) : null}
          </>
        ) : (
          <WebEditor
            dark={dark}
            key={`web-${noteId}-${mountNonce}`}
            onChange={handleChange}
            onErrorSpike={(message) => {
              setWebError(message);
              log(`webview error ${message}`);
            }}
            onLoadEndSpike={() =>
              log(`webview loadEnd at ${Math.round(performance.now() - mountRef.current)}ms`)
            }
            onReadySpike={onWebReady}
            onSave={handleSave}
            onSelectionChange={setSelection}
            value={value}
          />
        )}
      </View>

      <View className="border-t border-border px-3 py-1.5">
        {lines.map((line, index) => (
          <Text
            key={`${index}-${line}`}
            numberOfLines={1}
            className="text-xs text-muted-foreground"
          >
            {line}
          </Text>
        ))}
      </View>
    </View>
  );
}

function SpikeToggle({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className={`rounded-lg px-3 py-2 ${active ? "bg-primary" : "bg-secondary"}`}
    >
      <Text
        className={`text-sm font-medium ${active ? "text-primary-foreground" : "text-foreground"}`}
      >
        {label}
      </Text>
    </Pressable>
  );
}
