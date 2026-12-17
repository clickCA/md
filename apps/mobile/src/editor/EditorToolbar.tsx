import { Bold, Code, Heading1, Italic, Link, List, ListTodo } from "lucide-react-native";
import { Pressable, ScrollView } from "react-native";

import { useTheme } from "../theme/ThemeProvider";
import type { FormatAction } from "./format";

const ACTIONS: { action: FormatAction; label: string; Icon: typeof Bold }[] = [
  { action: "bold", label: "Bold", Icon: Bold },
  { action: "italic", label: "Italic", Icon: Italic },
  { action: "heading", label: "Heading", Icon: Heading1 },
  { action: "bulletList", label: "Bullet list", Icon: List },
  { action: "task", label: "Task", Icon: ListTodo },
  { action: "inlineCode", label: "Inline code", Icon: Code },
  { action: "link", label: "Link", Icon: Link },
];

/** Markdown format actions for the native editor (#156), acting on the
 * field's last known selection through the host. */
export function EditorToolbar({ onAction }: { onAction(action: FormatAction): void }) {
  const { theme } = useTheme();
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      accessibilityLabel="Formatting toolbar"
      className="border-t border-border bg-panel"
      contentContainerStyle={{ paddingHorizontal: 8, paddingVertical: 2 }}
    >
      {ACTIONS.map(({ action, label, Icon }) => (
        <Pressable
          key={action}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => onAction(action)}
          className="rounded-md p-2.5"
          style={({ pressed }) => (pressed ? { backgroundColor: theme.accent } : undefined)}
        >
          <Icon color={theme.foreground} size={20} />
        </Pressable>
      ))}
    </ScrollView>
  );
}
