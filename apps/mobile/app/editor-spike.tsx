import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, Keyboard, Pressable, ScrollView, Text, View } from "react-native";

import { useRouter } from "expo-router";

import { NativeEditor } from "../src/editor/NativeEditor";
import { StyledPreview } from "../src/editor/StyledPreview";
import { WebViewEditor } from "../src/editor/WebViewEditor";
import { generateLargeNote, noteStats, SMALL_NOTE } from "../src/editor/bench";
import type { EngineSpan } from "../src/editor/spans";
import type { EditorSelection } from "../src/editor/types";
import { vaultIpc } from "../src/lib/ipc";

/**
 * Dev-only editor-feel spike route (#130) — not product UI (#155
 * builds the real editor behind this interface). Both prototypes load
 * the same document and share the screen's state, so switching
 * implementations mid-edit proves the Editor interface swap:
 * (a) isolated CodeMirror WebView (`WebViewEditor`), (b) native
 * multiline `TextInput` (`NativeEditor`) with an engine-span styled
 * preview (`StyledPreview`, spans via `md_parse_spans` over the
 * vault-ffi dispatcher). Measurements are logged as `[editor-spike]`
 * (logcat via `make android-log`) and summarised on screen; the ADR
 * records what could and could not be measured.
 *
 * Handler timings below measure the JS `onChange` path only (state
 * update queued), never keystroke-to-glyph — that needs a recording
 * (see ADR unverified list).
 */

type Implementation = "native" | "webview";
type DocumentKind = "small" | "large";

const Pill = memo(function Pill({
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
      accessibilityState={{ selected: active }}
      onPress={onPress}
      className={`rounded-full px-3 py-1.5 ${active ? "bg-primary" : "bg-secondary"}`}
    >
      <Text className={active ? "text-primary-foreground" : "text-secondary-foreground"}>
        {label}
      </Text>
    </Pressable>
  );
});

export default function EditorSpike() {
  const router = useRouter();
  const [implementation, setImplementation] = useState<Implementation>("native");
  const [documentKind, setDocumentKind] = useState<DocumentKind>("small");
  const [value, setValue] = useState(SMALL_NOTE);
  const [base, setBase] = useState(SMALL_NOTE);
  const [selection, setSelection] = useState<EditorSelection>({ start: 0, end: 0 });
  const [autoCorrect, setAutoCorrect] = useState(true);
  const [preview, setPreview] = useState(false);
  const [spans, setSpans] = useState<EngineSpan[] | null>(null);
  const [spanStatus, setSpanStatus] = useState("spans: —");
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [changes, setChanges] = useState(0);
  const [lastHandlerMs, setLastHandlerMs] = useState<number | null>(null);
  const [handlerTotalMs, setHandlerTotalMs] = useState(0);
  const mountedAtRef = useRef<number | null>(null);
  const stateRef = useRef({ preview });
  useEffect(() => {
    stateRef.current = { preview };
  });

  const stats = useMemo(() => noteStats(value), [value]);

  useEffect(() => {
    mountedAtRef.current = performance.now();
    console.log(
      `[editor-spike] mount performance.now=${mountedAtRef.current.toFixed(1)}ms impl=native doc=small`,
    );
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) => {
      setKeyboardHeight(event.endCoordinates.height);
      console.log(`[editor-spike] keyboard show height=${event.endCoordinates.height}`);
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
      console.log("[editor-spike] keyboard hide");
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);

  // Back: close the styled preview first; otherwise let the router
  // pop this dev route (the shell's job in #141 is to intercept).
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (stateRef.current.preview) {
        setPreview(false);
        console.log("[editor-spike] back → preview closed");
        return true;
      }
      console.log("[editor-spike] back → not handled (router pops)");
      return false;
    });
    return () => subscription.remove();
  }, []);

  // Engine spans for the styled preview, debounced like a real editor
  // would (never per keystroke on a 10k-line document).
  useEffect(() => {
    if (!preview) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const started = performance.now();
      void vaultIpc
        .invoke<EngineSpan[]>("md_parse_spans", { text: value })
        .then((result) => {
          if (cancelled) return;
          const ms = performance.now() - started;
          setSpans(result);
          setSpanStatus(`spans: ${result.length} in ${ms.toFixed(1)}ms`);
          console.log(`[editor-spike] md_parse_spans ${result.length} spans ${ms.toFixed(1)}ms`);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setSpans(null);
          setSpanStatus("spans: unavailable (engine not reachable)");
          console.log(`[editor-spike] md_parse_spans failed: ${JSON.stringify(error)}`);
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [preview, value]);

  const handleChange = useCallback((text: string, nextSelection: EditorSelection) => {
    const started = performance.now();
    setValue(text);
    setSelection(nextSelection);
    setChanges((count) => count + 1);
    const ms = performance.now() - started;
    setLastHandlerMs(ms);
    setHandlerTotalMs((total) => total + ms);
  }, []);

  const handleSave = useCallback(
    (saveBase: string) => {
      // Spike: demonstrates the interface (host owns the affordance,
      // passes the loaded base). Production calls note_write with
      // this base and handles `stale` (#155).
      console.log(
        `[editor-spike] onSave(base=${noteStats(saveBase).utf8Bytes}B) current=${stats.utf8Bytes}B changed=${saveBase !== value}`,
      );
    },
    [stats.utf8Bytes, value],
  );

  const loadDocument = useCallback((kind: DocumentKind) => {
    const started = performance.now();
    const text = kind === "small" ? SMALL_NOTE : generateLargeNote();
    setDocumentKind(kind);
    setValue(text);
    setBase(text);
    setSelection({ start: 0, end: 0 });
    setChanges(0);
    setLastHandlerMs(null);
    setHandlerTotalMs(0);
    console.log(
      `[editor-spike] load ${kind} ${noteStats(text).utf8Bytes}B in ${(performance.now() - started).toFixed(1)}ms (state queued)`,
    );
  }, []);

  const switchImplementation = useCallback((next: Implementation) => {
    const started = performance.now();
    setImplementation(next);
    console.log(`[editor-spike] switch → ${next} at ${started.toFixed(1)}ms (mount follows)`);
  }, []);

  const editorProps = {
    value,
    onChange: handleChange,
    onSave: handleSave,
    selection,
    onSelectionChange: setSelection,
    autoCorrect,
  };

  return (
    <View className="flex-1 bg-background pt-12">
      <View className="flex-row items-center border-b border-border px-3 pb-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          className="p-2"
        >
          <Text className="text-base text-primary">←</Text>
        </Pressable>
        <Text className="flex-1 text-lg font-semibold text-foreground" numberOfLines={1}>
          Editor-feel spike
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => handleSave(base)}
          className="rounded-lg bg-primary px-3 py-2"
        >
          <Text className="font-medium text-primary-foreground">Save (base)</Text>
        </Pressable>
      </View>

      <View className="flex-row flex-wrap gap-2 border-b border-border px-3 py-2">
        <Pill
          label="Native TextInput"
          active={implementation === "native"}
          onPress={() => switchImplementation("native")}
        />
        <Pill
          label="WebView CodeMirror"
          active={implementation === "webview"}
          onPress={() => switchImplementation("webview")}
        />
        <Pill
          label="Small ~2KB"
          active={documentKind === "small"}
          onPress={() => loadDocument("small")}
        />
        <Pill
          label="Large 10k lines"
          active={documentKind === "large"}
          onPress={() => loadDocument("large")}
        />
        <Pill
          label={`Autocorrect ${autoCorrect ? "on" : "off"}`}
          active={autoCorrect}
          onPress={() => setAutoCorrect((v) => !v)}
        />
        <Pill
          label={preview ? "Preview: on" : "Preview: off"}
          active={preview}
          onPress={() => setPreview((v) => !v)}
        />
      </View>

      <Text className="border-b border-border px-4 py-1.5 text-xs text-muted-foreground">
        {implementation} · {stats.lines.toLocaleString()} lines · {stats.chars.toLocaleString()}{" "}
        chars · {stats.utf8Bytes.toLocaleString()}B · changes {changes} · handler{" "}
        {lastHandlerMs === null ? "—" : `${lastHandlerMs.toFixed(2)}ms`} (avg{" "}
        {changes === 0 ? "—" : `${(handlerTotalMs / changes).toFixed(2)}ms`}) · sel{" "}
        {selection.start}–{selection.end} · kb {keyboardHeight}px · {spanStatus}
      </Text>

      <View style={{ flex: 1 }}>
        {preview ? (
          <ScrollView keyboardShouldPersistTaps="handled">
            {spans ? (
              <StyledPreview text={value} spans={spans} />
            ) : (
              <Text className="px-4 py-3 text-muted-foreground">
                {spanStatus} — showing plain text
              </Text>
            )}
          </ScrollView>
        ) : implementation === "native" ? (
          <NativeEditor {...editorProps} />
        ) : (
          <WebViewEditor {...editorProps} />
        )}
      </View>

      <Text className="border-t border-border px-4 py-1.5 text-xs text-muted-foreground">
        Same document + Editor interface both ways — switching preserves text. Preview uses
        md_parse_spans (native mode). Back closes preview first.
      </Text>
    </View>
  );
}
