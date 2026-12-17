import { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";

import { Command, FileText, Search, X } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fileName } from "@md/shared";

import { useNoteSearch, type NoteSearchDeps } from "../notes/useNoteSearch";
import { highlightSegments } from "../notes/SearchResults";
import { useRegisterOverlay } from "../shell/OverlayStackProvider";
import { useTheme } from "../theme/ThemeProvider";
import {
  filterCommands,
  groupCommands,
  type CommandGroup,
  type PaletteCommand,
} from "./commandPalette";

interface PaletteRow {
  key: string;
  section: "notes" | CommandGroup;
  label: string;
  hint?: string;
  snippet?: string;
  run: () => void | Promise<void>;
}

/**
 * Mobile command palette (#147): the `@md/ui` palette's behaviour
 * (fuzzy commands, note results, one highlighted row, Enter runs it)
 * as a keyboard-safe bottom sheet. Note results come from the same
 * debounced `search_notes` hook as the drawer search (#146), so the
 * palette never invents a second search path.
 */
export function CommandPalette({
  dir,
  commands,
  onOpenNote,
  onClose,
  searchDeps,
}: {
  dir: string;
  commands: PaletteCommand[];
  onOpenNote(path: string, line: number): void;
  onClose(): void;
  searchDeps?: NoteSearchDeps;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  useRegisterOverlay("command-palette", true, onClose);

  const search = useNoteSearch(dir, searchDeps);
  const query = search.query;
  const trimmed = query.trim();

  const filtered = useMemo(() => filterCommands(commands, trimmed), [commands, trimmed]);
  const sections = useMemo(() => groupCommands(filtered), [filtered]);

  const rows = useMemo<PaletteRow[]>(() => {
    const noteRows: PaletteRow[] = trimmed
      ? search.hits.map((hit) => ({
          key: `note:${hit.path}`,
          section: "notes",
          label: fileName(hit.path),
          hint: hit.path,
          snippet: hit.matches[0]?.snippet,
          run: () => onOpenNote(hit.path, hit.matches[0]?.line ?? 1),
        }))
      : [];
    const commandRows: PaletteRow[] = filtered.map((command) => ({
      key: `command:${command.id}`,
      section: command.group,
      label: command.label,
      hint: command.hint,
      run: command.run,
    }));
    return [...noteRows, ...commandRows];
  }, [filtered, onOpenNote, search.hits, trimmed]);

  // Reset the cursor with the query during render (no effect round trip)
  // and clamp it while results settle.
  const [cursor, setCursor] = useState({ query, index: 0 });
  if (cursor.query !== query) setCursor({ query, index: 0 });
  const activeIndex = rows.length === 0 ? -1 : Math.min(cursor.index, rows.length - 1);

  const move = (delta: number) => {
    if (rows.length === 0) return;
    setCursor({ query, index: (activeIndex + delta + rows.length) % rows.length });
  };

  const select = (index: number) => {
    const row = rows[index];
    onClose();
    if (row) void row.run();
  };

  const renderRow = (row: PaletteRow) => {
    const index = rows.indexOf(row);
    const active = index === activeIndex;
    return (
      <Pressable
        key={row.key}
        accessibilityRole="button"
        accessibilityLabel={row.label}
        accessibilityState={{ selected: active }}
        onPress={() => select(index)}
        className={`flex-row items-center gap-2.5 rounded-md px-2.5 py-2 ${
          active ? "bg-accent" : ""
        }`}
      >
        {row.section === "notes" ? (
          <FileText color={theme["muted-foreground"]} size={16} />
        ) : (
          <Command color={theme.primary} size={16} />
        )}
        <View className="min-w-0 flex-1">
          <Text className="text-sm text-foreground" numberOfLines={1}>
            {row.label}
          </Text>
          {row.snippet ? (
            <Text className="text-[11px] text-muted-foreground" numberOfLines={1}>
              {highlightSegments(row.snippet, trimmed).map((segment, i) =>
                segment.highlighted ? (
                  <Text key={i} className="bg-primary/25 font-medium text-foreground">
                    {segment.text}
                  </Text>
                ) : (
                  <Text key={i}>{segment.text}</Text>
                ),
              )}
            </Text>
          ) : null}
        </View>
        {row.hint ? (
          <Text
            className="max-w-[40%] font-mono text-[10px] text-muted-foreground"
            numberOfLines={1}
          >
            {row.hint}
          </Text>
        ) : null}
      </Pressable>
    );
  };

  const hint = (text: string, destructive = false) => (
    <Text
      className={`px-3 py-2 text-xs ${destructive ? "text-destructive" : "text-muted-foreground"}`}
    >
      {text}
    </Text>
  );

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="flex-1 justify-end bg-black/50">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close command palette"
            className="absolute inset-0"
            onPress={onClose}
          />
          <View
            className="rounded-t-xl border border-border bg-popover"
            style={{ maxHeight: "78%", paddingBottom: insets.bottom + 8 }}
          >
            <View className="flex-row items-center gap-2 border-b border-border px-3">
              <Search color={theme["muted-foreground"]} size={18} />
              <TextInput
                accessibilityLabel="Command palette search"
                autoFocus
                value={query}
                onChangeText={search.setQuery}
                onKeyPress={({ nativeEvent }) => {
                  if (nativeEvent.key === "ArrowDown") move(1);
                  else if (nativeEvent.key === "ArrowUp") move(-1);
                  else if (nativeEvent.key === "Escape") onClose();
                }}
                onSubmitEditing={() => select(activeIndex)}
                placeholder="Jump to a note or run a command"
                placeholderTextColor={theme["muted-foreground"]}
                returnKeyType="search"
                className="h-12 flex-1 text-base text-foreground"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dismiss command palette"
                onPress={onClose}
                className="p-1"
              >
                <X color={theme["muted-foreground"]} size={18} />
              </Pressable>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" className="px-2 py-1">
              {trimmed !== "" ? (
                <View className="mb-1">
                  <Text className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Notes
                  </Text>
                  {search.loading ? hint("Searching notes…") : null}
                  {search.error ? hint(search.error, true) : null}
                  {!search.loading && !search.error && search.hits.length === 0
                    ? hint("No matching notes.")
                    : null}
                  {rows.filter((row) => row.section === "notes").map(renderRow)}
                </View>
              ) : null}

              {sections.map((section) => (
                <View key={section.group} className="mb-1">
                  <Text className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {section.title}
                  </Text>
                  {rows.filter((row) => row.section === section.group).map(renderRow)}
                </View>
              ))}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
