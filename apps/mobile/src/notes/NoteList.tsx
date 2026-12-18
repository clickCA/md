import { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { FlashList } from "@shopify/flash-list";
import { ChevronRight, Search } from "lucide-react-native";
import type { SearchHit } from "@md/shared";

import { useTheme } from "../theme/ThemeProvider";
import { flattenNoteTree, type NoteListRow } from "./groupNotes";
import { SearchResults } from "./SearchResults";
import { useNoteSearch } from "./useNoteSearch";

export function NoteList({
  notes,
  loading,
  refreshing,
  loadError,
  onRefresh,
  onOpenNote,
  dir = "",
  searchNotes,
  onOpenSearchHit,
}: {
  notes: string[];
  loading: boolean;
  refreshing: boolean;
  loadError: string | null;
  onRefresh(): void;
  onOpenNote(path: string): void;
  dir?: string;
  searchNotes?: (dir: string, query: string) => Promise<SearchHit[]>;
  onOpenSearchHit?: (path: string, line: number) => void;
}) {
  const { theme } = useTheme();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const search = useNoteSearch(dir, searchNotes ? { searchNotes } : undefined);
  const searching = search.query.trim() !== "";
  const rows = useMemo(() => flattenNoteTree(notes, collapsed), [notes, collapsed]);

  const openHit = (path: string, line: number) => {
    if (onOpenSearchHit) onOpenSearchHit(path, line);
    else onOpenNote(path);
  };

  const toggleFolder = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderRow = ({ item: row }: { item: NoteListRow }) => {
    if (row.kind === "folder") {
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Toggle folder ${row.path}`}
          accessibilityState={{ expanded: !row.collapsed }}
          onPress={() => toggleFolder(row.path)}
          className="h-9 flex-row items-center gap-1 rounded-md pr-2"
          style={({ pressed }) => [
            { paddingLeft: 6 + row.depth * 12 },
            pressed && { backgroundColor: theme["sidebar-accent"] },
          ]}
        >
          <ChevronRight
            color={theme["muted-foreground"]}
            size={14}
            style={{ transform: [{ rotate: row.collapsed ? "0deg" : "90deg" }] }}
          />
          <Text
            className="min-w-0 flex-1 font-ui text-[13px] text-sidebar-foreground"
            numberOfLines={1}
          >
            {row.name}
          </Text>
        </Pressable>
      );
    }
    const isSelected = selected === row.path;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open note ${row.path}`}
        accessibilityState={{ selected: isSelected }}
        onPress={() => {
          setSelected(row.path);
          onOpenNote(row.path);
        }}
        className={`h-9 flex-row items-center rounded-md pr-2 ${isSelected ? "bg-primary/15" : ""}`}
        style={({ pressed }) => [
          { paddingLeft: 6 + row.depth * 12 + 20 },
          pressed && !isSelected && { backgroundColor: theme["sidebar-accent"] },
        ]}
      >
        <Text
          className={`min-w-0 flex-1 text-[13px] ${
            isSelected ? "font-ui-medium text-primary" : "font-ui text-sidebar-foreground"
          }`}
          numberOfLines={1}
        >
          {row.name}
        </Text>
      </Pressable>
    );
  };

  return (
    <View className="flex-1">
      <View className="mx-1 mb-2 h-8 flex-row items-center gap-2 rounded-md border border-input bg-background px-2">
        <Search color={theme["muted-foreground"]} size={14} />
        <TextInput
          accessibilityLabel="Search notes"
          value={search.query}
          onChangeText={search.setQuery}
          placeholder="Search notes"
          placeholderTextColor={theme["muted-foreground"]}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          underlineColorAndroid="transparent"
          // Android's EditText padding + font padding overflow the fixed row
          // and clip the placeholder against its top edge.
          style={{ paddingVertical: 0, textAlignVertical: "center", includeFontPadding: false }}
          className="h-8 flex-1 font-ui text-[13px] text-foreground"
        />
      </View>
      {loadError ? (
        <Text className="mx-1 mb-2 rounded-md bg-destructive/10 px-2 py-1.5 font-ui text-xs text-destructive">
          {loadError}
        </Text>
      ) : null}
      {searching ? (
        <SearchResults
          query={search.query}
          hits={search.hits}
          loading={search.loading}
          error={search.error}
          onOpenHit={openHit}
        />
      ) : (
        <FlashList
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) => row.kind}
          extraData={selected}
          renderItem={renderRow}
          onRefresh={onRefresh}
          refreshing={refreshing}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 16 }}
          ListEmptyComponent={
            <Text className="px-2 py-6 text-center font-ui text-xs leading-relaxed text-muted-foreground">
              {loading ? "Loading notes…" : "No notes yet. Create one to get started."}
            </Text>
          }
        />
      )}
    </View>
  );
}
