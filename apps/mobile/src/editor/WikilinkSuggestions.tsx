import { Pressable, ScrollView, Text, View } from "react-native";

import { useTheme } from "../theme/ThemeProvider";
import type { NoteSuggestion } from "./wikilink";

/** `[[` autocomplete rows (#156), shown above the toolbar and keyboard. */
export function WikilinkSuggestions({
  suggestions,
  activeIndex,
  onSelect,
}: {
  suggestions: NoteSuggestion[];
  activeIndex: number;
  onSelect(note: NoteSuggestion): void;
}) {
  const { theme } = useTheme();
  if (suggestions.length === 0) return null;
  return (
    <View
      accessibilityLabel="Wikilink suggestions"
      className="border-t border-border bg-popover"
      style={{ maxHeight: 200 }}
    >
      <ScrollView keyboardShouldPersistTaps="handled">
        {suggestions.map((note, index) => (
          <Pressable
            key={note.path}
            accessibilityRole="button"
            accessibilityLabel={`Insert ${note.title}`}
            onPress={() => onSelect(note)}
            className="px-4 py-2"
            style={index === activeIndex ? { backgroundColor: theme.accent } : undefined}
          >
            <Text className="text-sm font-medium text-foreground" numberOfLines={1}>
              {note.title}
            </Text>
            <Text className="text-xs text-muted-foreground" numberOfLines={1}>
              {note.path}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
