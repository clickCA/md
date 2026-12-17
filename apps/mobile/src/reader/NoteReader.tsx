import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Linking, Pressable, Text, TextProps, View } from "react-native";

import { FlashList } from "@shopify/flash-list";
import Markdown, {
  type MarkdownStyleMap,
  type RenderRules,
} from "@ronradtke/react-native-markdown-display";
import { ChevronLeft, History, ImagePlus, Link2, Pencil, X } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { toVaultError } from "../lib/ipc";
import { useTheme } from "../theme/ThemeProvider";
import { DEFAULT_PREFERENCES, type ReaderTypography } from "../settings/preferences";
import { LinksPanel } from "./LinksPanel";
import {
  chunkIndexForLine,
  chunkReaderContent,
  prepareReaderContent,
  type ReaderChunk,
} from "./markdownContent";
import { ReaderImage } from "./ReaderImage";
import { useNoteReader, type NoteReaderDeps } from "./useNoteReader";

function SelectableText(props: TextProps) {
  return <Text {...props} selectable />;
}

const MODIFIED_LABEL = { clean: "Clean", modified: "Modified", untracked: "Untracked" } as const;

export function NoteReader({
  path,
  dirParam,
  targetLine,
  deps,
  typography = DEFAULT_PREFERENCES.reader,
  onBack,
  onOpenNote,
  onOpenImage,
  onOpenSource,
  onOpenExternal,
  onInsertImage,
  onOpenHistory,
  onEdit,
}: {
  path: string;
  dirParam?: string;
  targetLine?: number;
  deps?: NoteReaderDeps;
  /** Reading/code text sizes from the settings screen (#154). */
  typography?: ReaderTypography;
  onBack(): void;
  onOpenNote(path: string, dir: string): void;
  onOpenImage(src: string, alt: string, dir: string): void;
  onOpenSource(source: string, line: number, dir: string): void;
  onOpenExternal?(url: string): void;
  onInsertImage?(): Promise<string | null>;
  onOpenHistory?(path: string, dir: string): void;
  onEdit?(path: string, dir: string): void;
}) {
  const { theme, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const reader = useNoteReader(path, dirParam, deps);
  const [panelOpen, setPanelOpen] = useState(false);
  const [unresolved, setUnresolved] = useState<string | null>(null);
  const [insertedSnippet, setInsertedSnippet] = useState<string | null>(null);
  const [insertError, setInsertError] = useState<string | null>(null);
  const [inserting, setInserting] = useState(false);

  // No editor yet (#155): the returned snippet is shown here for copying.
  const handleInsertImage = useCallback(async () => {
    if (!onInsertImage || inserting) return;
    setInserting(true);
    setInsertError(null);
    try {
      const snippet = await onInsertImage();
      if (snippet) setInsertedSnippet(snippet);
    } catch (e) {
      const { code, message } = toVaultError(e);
      setInsertError(`[${code}] ${message}`);
    } finally {
      setInserting(false);
    }
  }, [inserting, onInsertImage]);

  const { linksAttempted, loadBrokenLinks } = reader;
  useEffect(() => {
    if (panelOpen && !linksAttempted) loadBrokenLinks();
  }, [panelOpen, linksAttempted, loadBrokenLinks]);

  const openExternal = useCallback(
    (url: string) => {
      if (onOpenExternal) onOpenExternal(url);
      else void Linking.openURL(url).catch(() => undefined);
    },
    [onOpenExternal],
  );

  const { resolveHref, resolveImage } = reader;
  const readerDir = reader.dir;
  const onLinkPress = useCallback(
    (url: string): boolean => {
      const action = resolveHref(url);
      if (action.type === "note") onOpenNote(action.path, readerDir);
      else if (action.type === "external") openExternal(action.url);
      else if (action.type === "image") onOpenImage(action.src, "", readerDir);
      else if (action.type === "unresolved") setUnresolved(action.target);
      return false;
    },
    [onOpenImage, onOpenNote, openExternal, resolveHref, readerDir],
  );

  const styles = useMemo<MarkdownStyleMap>(() => {
    const mono = "monospace";
    const { size, codeSize } = typography;
    const scale = size / DEFAULT_PREFERENCES.reader.size;
    const lineHeight = Math.round(size * 1.5);
    const codeLineHeight = Math.round(codeSize * 1.45);
    const heading = (base: number) => Math.round(base * scale);
    return {
      body: { color: theme.foreground, fontSize: size, lineHeight },
      heading1: {
        color: theme.heading,
        fontSize: heading(27),
        fontWeight: "700",
        marginTop: 18,
        marginBottom: 8,
      },
      heading2: {
        color: theme.heading,
        fontSize: heading(23),
        fontWeight: "700",
        marginTop: 16,
        marginBottom: 6,
      },
      heading3: {
        color: theme.heading,
        fontSize: heading(20),
        fontWeight: "600",
        marginTop: 14,
        marginBottom: 6,
      },
      heading4: {
        color: theme.heading,
        fontSize: heading(18),
        fontWeight: "600",
        marginTop: 12,
        marginBottom: 4,
      },
      heading5: {
        color: theme.heading,
        fontSize: heading(17),
        fontWeight: "600",
        marginTop: 12,
        marginBottom: 4,
      },
      heading6: {
        color: theme.heading,
        fontSize: heading(15),
        fontWeight: "600",
        marginTop: 12,
        marginBottom: 4,
      },
      paragraph: { marginTop: 5, marginBottom: 5 },
      text: { color: theme.foreground, fontSize: size, lineHeight },
      textgroup: { color: theme.foreground },
      strong: { fontWeight: "700", color: theme.foreground },
      em: { fontStyle: "italic" },
      s: { textDecorationLine: "line-through" },
      link: { color: theme.primary, textDecorationLine: "underline" },
      blocklink: { borderColor: theme.border },
      blockquote: {
        backgroundColor: theme.panel,
        borderLeftWidth: 3,
        borderLeftColor: theme.border,
        paddingHorizontal: 10,
        paddingVertical: 4,
        marginVertical: 6,
      },
      bullet_list: { marginVertical: 4 },
      ordered_list: { marginVertical: 4 },
      list_item: { marginVertical: 2 },
      bullet_list_icon: { color: theme.foreground, fontSize: size, marginRight: 8 },
      ordered_list_icon: { color: theme.foreground, fontSize: size, marginRight: 8 },
      bullet_list_content: { flex: 1 },
      ordered_list_content: { flex: 1 },
      code_inline: {
        fontFamily: mono,
        fontSize: codeSize,
        color: theme.foreground,
        backgroundColor: theme.muted,
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: 4,
        paddingHorizontal: 4,
        paddingVertical: 1,
      },
      code_block: {
        fontFamily: mono,
        fontSize: codeSize,
        lineHeight: codeLineHeight,
        color: theme.foreground,
        backgroundColor: theme.panel,
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: 4,
        padding: 10,
      },
      fence: {
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: 6,
        overflow: "hidden",
        marginVertical: 8,
      },
      fence_header: { backgroundColor: theme.muted, paddingHorizontal: 10, paddingVertical: 4 },
      fence_language_label: { fontFamily: mono, fontSize: 11, color: theme["muted-foreground"] },
      fence_copy_text: { fontSize: 11, color: theme["muted-foreground"] },
      fence_code: { backgroundColor: isDark ? theme.card : theme.panel, padding: 10 },
      fence_token: {
        fontFamily: mono,
        fontSize: codeSize,
        lineHeight: codeLineHeight,
        color: theme.foreground,
      },
      table: { borderWidth: 1, borderColor: theme.border, borderRadius: 4, marginVertical: 8 },
      th: { flex: 1, padding: 6, backgroundColor: theme.panel },
      td: { flex: 1, padding: 6 },
      tr: { borderBottomWidth: 1, borderColor: theme.border, flexDirection: "row" },
      hr: { backgroundColor: theme.border, height: 1, marginVertical: 12 },
      image: { borderRadius: 6 },
    };
  }, [isDark, theme, typography]);

  const rules = useMemo<RenderRules>(
    () => ({
      image: (node) => (
        <ReaderImage
          src={node.attributes.src ?? ""}
          alt={node.attributes.alt ?? ""}
          resolveImage={resolveImage}
          onOpen={(src, alt) => onOpenImage(src, alt, readerDir)}
        />
      ),
    }),
    [onOpenImage, resolveImage, readerDir],
  );

  const chunks = useMemo<ReaderChunk[]>(() => {
    if (reader.content === null) return [];
    return chunkReaderContent(prepareReaderContent(reader.content));
  }, [reader.content]);

  const initialScrollIndex =
    targetLine !== undefined && chunks.length > 0
      ? chunkIndexForLine(chunks, targetLine)
      : undefined;

  const renderChunk = useCallback(
    ({ item }: { item: ReaderChunk }) => (
      <Markdown
        style={styles}
        rules={rules}
        colorScheme={isDark ? "dark" : "light"}
        onLinkPress={onLinkPress}
        textcomponent={SelectableText}
      >
        {item.text}
      </Markdown>
    ),
    [isDark, onLinkPress, rules, styles],
  );

  return (
    <View
      className="flex-1 bg-background"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom }}
    >
      <View className="flex-row items-center gap-1 border-b border-border bg-panel px-3 py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={onBack}
          className="flex-row items-center p-2"
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <ChevronLeft color={theme.foreground} size={24} />
        </Pressable>
        <Text className="min-w-0 flex-1 text-sm font-medium text-foreground" numberOfLines={1}>
          {path}
        </Text>
        {reader.modified ? (
          <Text className="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
            {MODIFIED_LABEL[reader.modified]}
          </Text>
        ) : null}
        {onOpenHistory ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View history"
            onPress={() => onOpenHistory(path, readerDir)}
            className="p-2"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <History color={theme.foreground} size={20} />
          </Pressable>
        ) : null}
        {onEdit ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit note"
            onPress={() => onEdit(path, readerDir)}
            className="p-2"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            <Pencil color={theme.foreground} size={20} />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Links panel"
          accessibilityState={{ expanded: panelOpen }}
          onPress={() => setPanelOpen((open) => !open)}
          className="p-2"
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <Link2 color={theme.foreground} size={20} />
        </Pressable>
        {onInsertImage ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Insert image"
            accessibilityState={{ disabled: inserting }}
            disabled={inserting}
            onPress={() => void handleInsertImage()}
            className="p-2"
            style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
          >
            {inserting ? (
              <ActivityIndicator color={theme.foreground} size={20} />
            ) : (
              <ImagePlus color={theme.foreground} size={20} />
            )}
          </Pressable>
        ) : null}
      </View>

      {insertedSnippet ? (
        <View className="flex-row items-center gap-2 bg-muted px-4 py-2">
          <Text className="text-xs text-muted-foreground">Image inserted:</Text>
          <Text selectable className="min-w-0 flex-1 text-xs text-foreground" numberOfLines={2}>
            {insertedSnippet}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss inserted image notice"
            onPress={() => setInsertedSnippet(null)}
            className="p-1"
          >
            <X color={theme["muted-foreground"]} size={14} />
          </Pressable>
        </View>
      ) : null}

      {insertError ? (
        <View className="flex-row items-center gap-2 bg-destructive/10 px-4 py-2">
          <Text className="flex-1 text-xs text-destructive" numberOfLines={2}>
            {insertError}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss insert image error"
            onPress={() => setInsertError(null)}
            className="p-1"
          >
            <X color={theme.destructive} size={14} />
          </Pressable>
        </View>
      ) : null}

      {unresolved ? (
        <View className="flex-row items-center gap-2 bg-destructive/10 px-4 py-2">
          <Text className="flex-1 text-xs text-destructive" numberOfLines={1}>
            {`Unresolved link: ${unresolved}`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss unresolved link notice"
            onPress={() => setUnresolved(null)}
            className="p-1"
          >
            <X color={theme.destructive} size={14} />
          </Pressable>
        </View>
      ) : null}

      {panelOpen ? (
        <LinksPanel
          report={reader.brokenLinks}
          loading={reader.linksLoading}
          error={reader.linksError}
          onRescan={() => reader.loadBrokenLinks(true)}
          onOpenSource={(source, line) => onOpenSource(source, line, reader.dir)}
        />
      ) : reader.loading ? (
        <View className="flex-1 items-center justify-center gap-3">
          <ActivityIndicator color={theme.primary} />
          <Text className="text-sm text-muted-foreground">Loading note…</Text>
        </View>
      ) : reader.error ? (
        <View className="flex-1 items-center justify-center gap-3 px-6">
          <Text className="text-center text-sm text-destructive">{reader.error}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry"
            onPress={reader.retry}
            className="rounded-md border border-border bg-card px-3 py-2"
          >
            <Text className="text-sm font-medium text-foreground">Retry</Text>
          </Pressable>
        </View>
      ) : reader.content !== null && reader.content.trim() === "" ? (
        <Text className="px-6 py-8 text-sm text-muted-foreground">This note is empty.</Text>
      ) : (
        <FlashList
          data={chunks}
          keyExtractor={(chunk) => chunk.key}
          renderItem={renderChunk}
          initialScrollIndex={initialScrollIndex}
          contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12, paddingBottom: 32 }}
        />
      )}
    </View>
  );
}
