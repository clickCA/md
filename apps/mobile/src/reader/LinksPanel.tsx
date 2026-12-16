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
      <View className="flex-row items-center justify-between px-4 py-3">
        <Text className="text-base font-semibold text-foreground">Links</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Rescan links"
          disabled={loading}
          onPress={onRescan}
          className="rounded p-2"
          style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
        >
          <RefreshCw color={theme["muted-foreground"]} size={16} />
        </Pressable>
      </View>
      {error ? (
        <Text className="mx-4 bg-destructive/10 px-2 py-1.5 text-xs text-destructive">{error}</Text>
      ) : null}
      <FlashList
        data={report ?? []}
        keyExtractor={(link) => `${link.source}-${link.line}-${link.target}`}
        renderItem={({ item: link }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open source ${link.source} line ${link.line}`}
            onPress={() => onOpenSource(link.source, link.line)}
            className="px-4 py-2"
            style={({ pressed }) => [pressed && { backgroundColor: theme["sidebar-accent"] }]}
          >
            <Text className="text-sm text-destructive" numberOfLines={1}>
              {link.target}
            </Text>
            <Text className="text-xs text-muted-foreground" numberOfLines={1}>
              {fileName(link.source)} · L{link.line} · {link.kind}
            </Text>
          </Pressable>
        )}
        ListEmptyComponent={
          <Text className="px-4 py-6 text-sm leading-relaxed text-muted-foreground">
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
