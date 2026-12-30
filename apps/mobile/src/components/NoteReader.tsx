import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextProps,
  View,
} from "react-native";

import * as Clipboard from "expo-clipboard";
import Markdown, {
  type MarkdownStyleMap,
  type RenderRules,
} from "@ronradtke/react-native-markdown-display";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
import { GalleryOffIcon } from "@solar-icons/react-native/linear/gallery-off";
import { TagIcon } from "@solar-icons/react-native/linear/tag";

import { useTheme } from "../theme/ThemeProvider";
import {
  chunkReaderContent,
  classifyReaderHref,
  decodeSafe,
  normalizeVaultPath,
  prepareReaderContent,
  resolveNoteTarget,
} from "../lib/readerContent";

/** Reading face for prose, matching the desktop preview's serif stack. */
const SERIF = Platform.select({ ios: "Georgia", default: "serif" });

function SelectableText(props: TextProps) {
  return <Text {...props} selectable />;
}

/**
 * Image that keeps its intrinsic aspect ratio once its size is known, and
 * shows a labelled placeholder when the file is missing instead of leaving
 * an empty hole in the note.
 */
function VaultImage({ uri, alt }: { uri: string; alt: string }) {
  const { theme } = useTheme();
  const [ratio, setRatio] = useState(16 / 9);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    Image.getSize(
      uri,
      (width, height) => {
        if (!cancelled && width > 0 && height > 0) setRatio(width / height);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [uri]);

  if (failed) {
    const label = alt || decodeSafe(uri.split("/").pop() ?? "");
    return (
      <View className="my-2 flex-row items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2.5">
        <GalleryOffIcon color={theme["muted-foreground"]} size={16} />
        <Text className="min-w-0 flex-1 font-ui text-[12px] text-muted-foreground" numberOfLines={1}>
          Image not found{label ? ` · ${label}` : ""}
        </Text>
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      style={{ width: "100%", aspectRatio: ratio, borderRadius: 8 }}
      resizeMode="contain"
      onError={() => setFailed(true)}
      accessible={alt.length > 0}
      accessibilityLabel={alt || undefined}
    />
  );
}

/**
 * Turns an image src into a loadable URI: remote/data URIs pass through,
 * vault paths (known to the file list) resolve from the vault root, and
 * anything else resolves relative to the note's folder.
 */
function resolveImageUri(
  src: string,
  notePath: string,
  vaultUri: string,
  notes: string[],
): string | null {
  const raw = src.trim().replace(/^<|>$/g, "");
  if (!raw) return null;
  if (/^(https?:|data:|file:)/i.test(raw)) return raw;
  const decoded = decodeSafe(raw).replace(/^\.\//, "");
  const known = new Set(notes);
  let resolved: string | null = null;
  const direct = normalizeVaultPath(decoded);
  if (direct && known.has(direct)) {
    resolved = direct;
  } else {
    const base = notePath.includes("/") ? notePath.slice(0, notePath.lastIndexOf("/")) : "";
    const relative = normalizeVaultPath(base ? `${base}/${decoded}` : decoded);
    resolved = relative && known.has(relative) ? relative : (relative ?? direct);
  }
  if (!resolved) return null;
  return `${vaultUri}/${resolved.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * Reading view for a note: rendered markdown under the note title, with
 * wikilinks that jump between notes and a serif reading face.
 */
export function NoteReader({
  path,
  content,
  notes,
  vaultUri,
  onOpenNote,
  tags = [],
  onTagPress,
  onManageTags,
}: {
  path: string;
  content: string;
  notes: string[];
  vaultUri: string;
  onOpenNote(path: string): void;
  tags?: string[];
  onTagPress?(tag: string): void;
  onManageTags?(): void;
}) {
  const { theme, isDark } = useTheme();
  const [notice, setNotice] = useState<string | null>(null);

  const fileName = path.split("/").pop() ?? path;
  const title = fileName.replace(/\.md$/i, "");

  const styles = useMemo<MarkdownStyleMap>(() => {
    const mono = "JetBrainsMono_400Regular";
    const size = 17;
    const codeSize = 13;
    const lineHeight = Math.round(size * 1.7);
    const codeLineHeight = Math.round(codeSize * 1.65);
    return {
      body: {
        color: theme.foreground,
        fontFamily: SERIF,
        fontSize: size,
        lineHeight,
      },
      heading1: {
        color: theme.heading,
        fontFamily: SERIF,
        fontSize: 27,
        fontWeight: "700",
        lineHeight: 34,
        marginTop: 24,
        marginBottom: 16,
      },
      heading2: {
        color: theme.heading,
        fontFamily: SERIF,
        fontSize: 24,
        fontWeight: "600",
        lineHeight: 31,
        marginTop: 32,
        marginBottom: 12,
      },
      heading3: {
        color: theme.heading,
        fontFamily: SERIF,
        fontSize: 20,
        fontWeight: "600",
        lineHeight: 27,
        marginTop: 24,
        marginBottom: 8,
      },
      heading4: {
        color: theme.heading,
        fontFamily: SERIF,
        fontSize: 18,
        fontWeight: "600",
        lineHeight: 25,
        marginTop: 20,
        marginBottom: 8,
      },
      heading5: {
        color: theme.heading,
        fontFamily: SERIF,
        fontSize: 18,
        fontWeight: "600",
        lineHeight: 25,
        marginTop: 20,
        marginBottom: 8,
      },
      heading6: {
        color: theme["muted-foreground"],
        fontFamily: SERIF,
        fontSize: 17,
        fontWeight: "600",
        lineHeight: 25,
        marginTop: 20,
        marginBottom: 8,
      },
      paragraph: { marginTop: 12, marginBottom: 12 },
      text: {
        color: theme.foreground,
        fontFamily: SERIF,
        fontSize: size,
        lineHeight,
      },
      textgroup: { color: theme.foreground },
      strong: { fontWeight: "600", color: theme.foreground },
      em: { fontStyle: "italic" },
      s: { textDecorationLine: "line-through" },
      link: {
        color: theme.primary,
        textDecorationLine: "underline",
        textDecorationColor: `${theme.primary}66`,
      },
      blocklink: { borderColor: theme.border },
      blockquote: {
        borderLeftWidth: 2,
        borderLeftColor: theme.border,
        paddingLeft: 16,
        marginVertical: 16,
        opacity: 0.75,
      },
      bullet_list: { marginVertical: 12, paddingLeft: 20 },
      ordered_list: { marginVertical: 12, paddingLeft: 20 },
      list_item: { marginVertical: 2 },
      bullet_list_icon: {
        color: theme.foreground,
        fontFamily: SERIF,
        fontSize: size,
        marginRight: 8,
      },
      ordered_list_icon: {
        color: theme.foreground,
        fontFamily: SERIF,
        fontSize: size,
        marginRight: 8,
      },
      bullet_list_content: { flex: 1 },
      ordered_list_content: { flex: 1 },
      code_inline: {
        fontFamily: mono,
        fontSize: codeSize,
        lineHeight: Math.round(codeSize * 1.4),
        color: theme.primary,
        backgroundColor: theme.muted,
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: 5,
        paddingHorizontal: 4,
        paddingVertical: 1,
      },
      code_block: {
        fontFamily: mono,
        fontSize: codeSize,
        lineHeight: codeLineHeight,
        color: theme.foreground,
        backgroundColor: theme.panel,
        padding: 16,
      },
      fence: {
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: 9,
        overflow: "hidden",
        marginVertical: 20,
      },
      fence_header: {
        backgroundColor: theme.muted,
        paddingHorizontal: 16,
        paddingVertical: 6,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
      },
      fence_language_label: {
        fontFamily: mono,
        fontSize: 11,
        color: theme["muted-foreground"],
      },
      fence_copy_text: { fontSize: 11, color: theme["muted-foreground"] },
      fence_code: {
        backgroundColor: isDark ? theme.card : theme.panel,
        paddingHorizontal: 18,
        paddingVertical: 16,
      },
      fence_token: {
        fontFamily: mono,
        fontSize: codeSize,
        lineHeight: codeLineHeight,
        color: theme.foreground,
      },
      table: {
        borderWidth: 1,
        borderColor: theme.border,
        borderRadius: 4,
        marginVertical: 16,
        fontSize: 14,
      },
      th: {
        flex: 1,
        paddingHorizontal: 12,
        paddingVertical: 6,
        backgroundColor: theme.muted,
        fontSize: 14,
        lineHeight: 20,
        textAlign: "left",
      },
      td: {
        flex: 1,
        paddingHorizontal: 12,
        paddingVertical: 6,
        fontSize: 14,
        lineHeight: 20,
        textAlign: "left",
      },
      tr: { borderBottomWidth: 1, borderColor: theme.border, flexDirection: "row" },
      hr: { backgroundColor: theme.border, height: 1, marginVertical: 8 },
      image: { borderRadius: 6 },
    };
  }, [isDark, theme]);

  const onLinkPress = useCallback(
    (href: string): boolean => {
      const action = classifyReaderHref(href, path, notes);
      if (action.type === "note") {
        setNotice(null);
        onOpenNote(action.path);
      } else if (action.type === "external") {
        void Linking.openURL(action.url).catch(() => undefined);
      } else if (action.type === "unresolved") {
        setNotice(`Note not found: ${action.target}`);
      }
      return false;
    },
    [notes, onOpenNote, path],
  );

  const rules = useMemo<RenderRules>(
    () => ({
      image: (node) => {
        const uri = resolveImageUri(node.attributes.src ?? "", path, vaultUri, notes);
        if (!uri) return null;
        return <VaultImage key={node.key} uri={uri} alt={node.attributes.alt ?? ""} />;
      },
    }),
    [notes, path, vaultUri],
  );

  const chunks = useMemo(
    () =>
      chunkReaderContent(
        prepareReaderContent(content, (src) => resolveNoteTarget(src, path, notes) ?? src),
      ),
    [content, notes, path],
  );

  const onCopyCode = useCallback((code: string) => {
    void Clipboard.setStringAsync(code);
  }, []);

  return (
    <View className="flex-1">
      {notice ? (
        <View className="mx-4 mt-2 flex-row items-center gap-2 rounded-lg bg-destructive-soft px-3 py-2">
          <Text className="flex-1 font-ui text-[13px] text-destructive" numberOfLines={1}>
            {notice}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss notice"
            onPress={() => setNotice(null)}
            className="p-0.5"
          >
            <CloseIcon color={theme.destructive} size={16} />
          </Pressable>
        </View>
      ) : null}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 56 }}
      >
        <Text
          style={{
            fontFamily: SERIF,
            fontWeight: "700",
            color: theme.heading,
            fontSize: 31,
            lineHeight: 38,
            letterSpacing: -0.3,
            paddingTop: 10,
            paddingBottom: 4,
          }}
        >
          {title}
        </Text>
        {tags.length > 0 || onManageTags ? (
          <View className="flex-row flex-wrap items-center gap-1.5 pb-2 pt-1">
            {tags.map((tag) => (
              <Pressable
                key={tag}
                accessibilityRole="button"
                accessibilityLabel={`Filter by tag #${tag}`}
                onPress={() => onTagPress?.(tag)}
                className="h-7 flex-row items-center rounded-full border border-border bg-muted px-2.5"
              >
                <Text className="font-ui-medium text-[12px] text-muted-foreground">#{tag}</Text>
              </Pressable>
            ))}
            {onManageTags ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Manage tags for this note"
                onPress={onManageTags}
                className="h-7 flex-row items-center gap-1 rounded-full border border-dashed border-border px-2.5"
              >
                <TagIcon color={theme["muted-foreground"]} size={13} />
                <Text className="font-ui-medium text-[12px] text-muted-foreground">
                  {tags.length > 0 ? "Edit tags" : "Add tags"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {content.trim() === "" ? (
          <Text className="py-6 font-ui text-[14px] text-muted-foreground">
            This note is empty. Tap the pencil to start writing.
          </Text>
        ) : (
          chunks.map((chunk) => (
            <Markdown
              key={chunk.key}
              style={styles}
              rules={rules}
              colorScheme={isDark ? "dark" : "light"}
              onLinkPress={onLinkPress}
              onCopyCode={onCopyCode}
              textcomponent={SelectableText}
            >
              {chunk.text}
            </Markdown>
          ))
        )}
      </ScrollView>
    </View>
  );
}
