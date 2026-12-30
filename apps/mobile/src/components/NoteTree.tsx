import type { ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { AltArrowRightIcon } from "@solar-icons/react-native/linear/alt-arrow-right";
import { FilePlusIcon } from "@solar-icons/react-native/linear/file-plus";
import { MenuDotsIcon } from "@solar-icons/react-native/linear/menu-dots";
import type { ChangeStatus, FileNode, SearchHit } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";

const STATUS_DOT: Record<ChangeStatus, string> = {
  M: "bg-modified",
  U: "bg-added",
  C: "bg-destructive",
};

/** Obsidian-style file explorer rows: 36px tall, folders fold, notes highlight. */
export function NoteTree({
  tree,
  activePath,
  expanded,
  onToggleFolder,
  onOpenNote,
  onEntryActions,
}: {
  tree: FileNode[];
  activePath: string;
  expanded: Record<string, boolean>;
  onToggleFolder(path: string): void;
  onOpenNote(path: string): void;
  onEntryActions?(node: FileNode): void;
}) {
  const { theme } = useTheme();

  const renderNodes = (nodes: FileNode[], depth = 0): ReactNode[] =>
    nodes.map((node) => {
      const isFolder = node.type === "folder";
      const isOpen = Boolean(expanded[node.path]);
      const isActive = !isFolder && node.path === activePath;
      const name = isFolder ? node.name : node.name.replace(/\.md$/i, "");

      return (
        <View key={node.id}>
          <View className="flex-row items-center">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isFolder ? `Toggle folder ${node.path}` : `Open note ${node.path}`
              }
              accessibilityState={isFolder ? { expanded: isOpen } : { selected: isActive }}
              onPress={() => (isFolder ? onToggleFolder(node.path) : onOpenNote(node.path))}
              className={`h-9 flex-1 flex-row items-center rounded-[9px] pr-2 ${isActive ? "bg-primary-soft" : ""}`}
              style={({ pressed }) => [
                { paddingLeft: 4 + depth * 14 },
                pressed && !isActive && { backgroundColor: theme["sidebar-accent"] },
              ]}
            >
              {/* Indent guides: one hairline per ancestor folder level. */}
              {Array.from({ length: depth }).map((_, level) => (
                <View
                  key={level}
                  className="absolute bottom-0 top-0 w-px bg-border"
                  style={{ left: 11 + level * 14 }}
                />
              ))}
              {isFolder ? (
                <AltArrowRightIcon
                  color={theme["muted-foreground"]}
                  size={16}
                  style={{ transform: [{ rotate: isOpen ? "90deg" : "0deg" }] }}
                />
              ) : null}
              <Text
                className={`min-w-0 flex-1 text-[14px] ${
                  isActive
                    ? "font-ui-medium text-primary"
                    : isFolder
                      ? "font-ui-medium text-sidebar-foreground"
                      : "font-ui text-sidebar-foreground"
                }`}
                style={{ marginLeft: isFolder ? 2 : 21 }}
                numberOfLines={1}
              >
                {name}
              </Text>
              {node.status ? (
                <View className={`ml-2 size-1.5 rounded-full ${STATUS_DOT[node.status]}`} />
              ) : null}
            </Pressable>
            {onEntryActions ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`More actions for ${node.path}`}
                onPress={() => onEntryActions(node)}
                hitSlop={4}
                className="h-9 w-8 items-center justify-center rounded-[7px]"
                style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
              >
                <MenuDotsIcon color={theme["muted-foreground"]} size={17} />
              </Pressable>
            ) : null}
          </View>
          {isFolder && isOpen && node.children
            ? renderNodes(node.children, depth + 1)
            : null}
        </View>
      );
    });

  return <ScrollView contentContainerStyle={{ paddingBottom: 12 }}>{renderNodes(tree)}</ScrollView>;
}

export interface SnippetSegment {
  text: string;
  highlighted: boolean;
}

export function highlightSegments(text: string, query: string): SnippetSegment[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [{ text, highlighted: false }];
  const haystack = text.toLowerCase();
  const segments: SnippetSegment[] = [];
  let from = 0;
  let at = haystack.indexOf(needle, from);
  if (at === -1) return [{ text, highlighted: false }];
  while (at !== -1) {
    if (at > from) segments.push({ text: text.slice(from, at), highlighted: false });
    segments.push({ text: text.slice(at, at + needle.length), highlighted: true });
    from = at + needle.length;
    at = haystack.indexOf(needle, from);
  }
  if (from < text.length) segments.push({ text: text.slice(from), highlighted: false });
  return segments;
}

/** Full-text hits with highlighted snippets, plus a create row for a new title. */
export function SearchHits({
  query,
  hits,
  onCreate,
  onOpen,
}: {
  query: string;
  hits: SearchHit[];
  onCreate(title: string): void;
  onOpen(path: string): void;
}) {
  const { theme } = useTheme();
  const trimmed = query.trim();
  const needle = trimmed.toLowerCase();
  const hasExact = hits.some((hit) => {
    const file = hit.path.split("/").pop()?.replace(/\.md$/i, "") ?? "";
    return hit.title.toLowerCase() === needle || file.toLowerCase() === needle;
  });

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
      {hits.length === 0 ? (
        <Text className="px-2 py-6 text-center font-ui text-[13px] text-muted-foreground">
          No matches.
        </Text>
      ) : null}
      {hits.map((hit) => (
        <Pressable
          key={hit.path}
          accessibilityRole="button"
          accessibilityLabel={`Open search result ${hit.path}`}
          onPress={() => onOpen(hit.path)}
          className="gap-0.5 rounded-[9px] px-2.5 py-2"
          style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
        >
          <Text
            className="font-ui-medium text-[14px] text-sidebar-foreground"
            numberOfLines={1}
          >
            {hit.title}
          </Text>
          {hit.tags.length > 0 ? (
            <View className="mt-0.5 flex-row flex-wrap gap-1">
              {hit.tags.map((tag) => (
                <Text
                  key={tag}
                  accessibilityLabel={`Tagged #${tag}`}
                  className="rounded-full bg-primary-soft px-1.5 py-0.5 font-ui-medium text-[10px] text-primary"
                >
                  #{tag}
                </Text>
              ))}
            </View>
          ) : null}
          <Text className="font-ui text-[12px] leading-5 text-muted-foreground" numberOfLines={2}>
            {highlightSegments(hit.snippet, query).map((segment, index) =>
              segment.highlighted ? (
                <Text
                  key={index}
                  className="rounded-sm bg-primary-highlight font-ui-medium text-foreground"
                >
                  {segment.text}
                </Text>
              ) : (
                <Text key={index}>{segment.text}</Text>
              ),
            )}
          </Text>
        </Pressable>
      ))}
      {trimmed && !hasExact ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Create note ${trimmed}`}
          onPress={() => onCreate(trimmed)}
          className="mt-1 h-10 flex-row items-center gap-2 rounded-[9px] px-2.5"
          style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
        >
          <FilePlusIcon color={theme.primary} size={16} />
          <Text className="min-w-0 flex-1 font-ui-medium text-[14px] text-primary" numberOfLines={1}>
            Create “{trimmed}”
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}
