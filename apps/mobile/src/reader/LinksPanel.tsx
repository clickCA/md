import { Pressable, Text, View } from "react-native";

import { FlashList } from "@shopify/flash-list";
import { RefreshCw } from "lucide-react-native";
import { fileName, type BrokenLink } from "@md/shared";

import { useTheme } from "../theme/ThemeProvider";

export function LinksPanel({
  report,
  loading,
  error,
  onRescan,
  onOpenSource,
}: {
  report: BrokenLink[] | null;
  loading: boolean;
  error: string | null;
  onRescan(): void;
  onOpenSource(source: string, line: number): void;
}) {
  const { theme } = useTheme();
  return (
    <View className="flex-1">
      <View className="h-8 flex-row items-center justify-between pr-2 pl-4">
        <Text className="font-ui-medium text-xs text-muted-foreground">Links</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Rescan links"
          disabled={loading}
          onPress={onRescan}
          className="h-6 w-6 items-center justify-center rounded"
          style={({ pressed }) => [
            (pressed || loading) && { backgroundColor: theme.accent },
            loading && { opacity: 0.5 },
          ]}
        >
          <RefreshCw color={theme["muted-foreground"]} size={14} />
        </Pressable>
      </View>
      {error ? (
        <Text className="mx-4 rounded-md bg-destructive/10 px-2 py-1.5 font-ui text-xs text-destructive">
          {error}
        </Text>
      ) : null}
      <FlashList
        data={report ?? []}
        keyExtractor={(link) => `${link.source}-${link.line}-${link.target}`}
        contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: 16 }}
        renderItem={({ item: link }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open source ${link.source} line ${link.line}`}
            onPress={() => onOpenSource(link.source, link.line)}
            className="rounded-md px-2 py-1.5"
            style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
          >
            <View className="flex-row items-baseline gap-2">
              <Text
                className={`shrink-0 rounded-sm px-1 font-code text-[9px] tracking-wide uppercase ${
                  link.kind === "wiki" ? "bg-modified/15 text-modified" : "bg-added/15 text-added"
                }`}
              >
                {link.kind}
              </Text>
              <Text
                className="min-w-0 flex-1 font-ui text-[13px] leading-5 text-destructive"
                numberOfLines={1}
              >
                {link.target}
              </Text>
            </View>
            <View className="flex-row items-baseline gap-2 pl-0.5">
              <Text
                className="min-w-0 flex-1 font-ui text-[11px] leading-4 text-muted-foreground"
                numberOfLines={1}
              >
                {fileName(link.source)}
              </Text>
              <Text className="shrink-0 font-code text-[10px] leading-4 text-muted-foreground">
                L{link.line}
              </Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={
          <Text className="px-2 py-4 font-ui text-[13px] leading-relaxed text-muted-foreground">
            {loading
              ? "Scanning links…"
              : report === null
                ? "Scan the vault for unresolved [[wikilinks]] and relative Markdown links."
                : "All links resolve — no broken references."}
          </Text>
        }
      />
    </View>
  );
}
