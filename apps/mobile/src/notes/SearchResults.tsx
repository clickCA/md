import { Pressable, Text, View } from "react-native";

import { FlashList } from "@shopify/flash-list";
import { fileName, type SearchHit } from "@md/shared";

import { useTheme } from "../theme/ThemeProvider";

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

export function SearchResults({
  query,
  hits,
  loading,
  error,
  onOpenHit,
}: {
  query: string;
  hits: SearchHit[];
  loading: boolean;
  error: string | null;
  onOpenHit(path: string, line: number): void;
}) {
  const { theme } = useTheme();
  const q = query.trim();

  if (error) {
    return (
      <Text className="mx-1 rounded-md bg-destructive/10 px-2 py-1.5 font-ui text-xs text-destructive">
        {error}
      </Text>
    );
  }
  if (!q) return null;
  if (loading) {
    return (
      <Text className="px-2 py-6 text-center font-ui text-[13px] text-muted-foreground">
        Searching…
      </Text>
    );
  }
  if (hits.length === 0) {
    return (
      <Text className="px-2 py-6 text-center font-ui text-[13px] text-muted-foreground">
        No matches.
      </Text>
    );
  }

  return (
    <FlashList
      data={hits}
      keyExtractor={(hit) => hit.path}
      getItemType={(hit) => `hit:${hit.path}`}
      contentContainerStyle={{ paddingBottom: 16 }}
      renderItem={({ item: hit }) => (
        <View className="mb-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open search result ${hit.path}`}
            onPress={() => onOpenHit(hit.path, hit.matches[0]?.line ?? 1)}
            className="rounded-md px-2 py-1"
            style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
          >
            <Text className="font-ui-medium text-[13px] text-sidebar-foreground" numberOfLines={1}>
              {fileName(hit.path)}
            </Text>
          </Pressable>
          {hit.matches.map((match) => (
            <Pressable
              key={match.line}
              accessibilityRole="button"
              accessibilityLabel={`Open ${hit.path} at line ${match.line}`}
              onPress={() => onOpenHit(hit.path, match.line)}
              className="flex-row gap-2 rounded-md px-2 py-0.5"
              style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
            >
              <Text className="w-5 text-right font-code text-[10px] leading-5 text-muted-foreground">
                {match.line}
              </Text>
              <Text
                className="min-w-0 flex-1 font-ui text-xs leading-5 text-muted-foreground"
                numberOfLines={2}
              >
                {highlightSegments(match.snippet, q).map((segment, i) =>
                  segment.highlighted ? (
                    <Text
                      key={i}
                      className="rounded-sm bg-primary/25 font-ui-medium text-foreground"
                    >
                      {segment.text}
                    </Text>
                  ) : (
                    <Text key={i}>{segment.text}</Text>
                  ),
                )}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      style={{ flex: 1 }}
    />
  );
}
