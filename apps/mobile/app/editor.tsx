import { useCallback, useEffect, useRef } from "react";
import { ActivityIndicator, BackHandler, Pressable, Text, View } from "react-native";

import { useLocalSearchParams, useRouter } from "expo-router";
import { Check, ChevronLeft, Eye } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Editor, type EditorHandle } from "../src/editor/Editor";
import { EditorToolbar } from "../src/editor/EditorToolbar";
import type { TextEdit } from "../src/editor/format";
import { useEditorComposer } from "../src/editor/useEditorComposer";
import { useNoteEditor } from "../src/editor/useNoteEditor";
import { WikilinkSuggestions } from "../src/editor/WikilinkSuggestions";
import { registerMobileSharedHosts } from "../src/lib/sharedHost";
import { useNoteList } from "../src/notes/useNoteList";
import { useTheme } from "../src/theme/ThemeProvider";

registerMobileSharedHosts();

export default function EditorRoute() {
  const params = useLocalSearchParams<{ path: string; dir?: string; new?: string }>();
  const path = typeof params.path === "string" ? params.path : "";
  const dirParam = typeof params.dir === "string" && params.dir ? params.dir : undefined;
  const isNew = params.new === "1";
  // One session per note: switching notes remounts instead of mutating refs.
  const key = `${path}\0${dirParam ?? ""}\0${isNew ? "new" : "edit"}`;
  return <EditorScreen key={key} path={path} dirParam={dirParam} isNew={isNew} />;
}

const STATUS_LABEL = {
  idle: "",
  dirty: "Unsaved",
  saving: "Saving…",
  saved: "Saved",
  error: "Save failed",
  stale: "Changed on disk",
} as const;

function EditorScreen({
  path,
  dirParam,
  isNew,
}: {
  path: string;
  dirParam?: string;
  isNew: boolean;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const editor = useNoteEditor({ path, dirParam, isNew });
  const { notes } = useNoteList(editor.dir);
  const editorRef = useRef<EditorHandle | null>(null);
  const onEdit = useCallback((edit: TextEdit) => {
    editorRef.current?.applyEdit(edit);
  }, []);
  const composer = useEditorComposer({
    document: editor.doc ?? "",
    notes,
    onChangeText: editor.onChange,
    onEdit,
  });
  const { confirmLeave } = editor;
  const { dismiss } = composer;
  const hasSuggestions = composer.suggestions.length > 0;

  const leave = useCallback(() => router.back(), [router]);
  const onBack = useCallback(() => {
    if (hasSuggestions) {
      dismiss();
      return;
    }
    confirmLeave(leave);
  }, [confirmLeave, dismiss, hasSuggestions, leave]);

  // System back runs the same unsaved-state guard as the header button.
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onBack();
      return true;
    });
    return () => subscription.remove();
  }, [onBack]);

  const button = ({ pressed }: { pressed: boolean }) => [
    pressed && { backgroundColor: theme.accent },
  ];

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
          style={button}
        >
          <ChevronLeft color={theme.foreground} size={24} />
        </Pressable>
        <Text className="min-w-0 flex-1 text-sm font-medium text-foreground" numberOfLines={1}>
          {path}
        </Text>
        <Text className="text-xs text-muted-foreground">
          {STATUS_LABEL[editor.saveState.status]}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save note"
          onPress={editor.flush}
          className="p-2"
          style={button}
        >
          <Check color={theme.foreground} size={20} />
        </Pressable>
        {!isNew ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to preview"
            onPress={onBack}
            className="p-2"
            style={button}
          >
            <Eye color={theme.foreground} size={20} />
          </Pressable>
        ) : null}
      </View>

      {editor.saveState.status === "stale" ? (
        <View className="flex-row items-center gap-3 bg-destructive/10 px-4 py-2">
          <Text className="flex-1 text-xs text-destructive">
            This note changed on disk since it was opened.
          </Text>
          <Pressable accessibilityRole="button" onPress={editor.reload} className="py-1">
            <Text className="text-xs font-medium text-primary">Reload</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={editor.overwrite} className="py-1">
            <Text className="text-xs font-medium text-primary">Overwrite</Text>
          </Pressable>
        </View>
      ) : editor.saveState.status === "error" ? (
        <View className="flex-row items-center gap-3 bg-destructive/10 px-4 py-2">
          <Text className="flex-1 text-xs text-destructive" numberOfLines={2}>
            {editor.saveState.error}
          </Text>
          <Pressable accessibilityRole="button" onPress={editor.retry} className="py-1">
            <Text className="text-xs font-medium text-primary">Retry</Text>
          </Pressable>
        </View>
      ) : null}

      {!path ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-destructive">
            [invalid-input] No note path.
          </Text>
        </View>
      ) : editor.loading ? (
        <View className="flex-1 items-center justify-center gap-3">
          <ActivityIndicator color={theme.primary} />
          <Text className="text-sm text-muted-foreground">Loading note…</Text>
        </View>
      ) : editor.loadError ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-center text-sm text-destructive">{editor.loadError}</Text>
        </View>
      ) : editor.doc !== null ? (
        <>
          <Editor
            key={editor.docKey}
            editorRef={editorRef}
            value={editor.doc}
            onChange={composer.onChange}
            onSelectionChange={composer.onSelectionChange}
            onSave={editor.onSave}
          />
          <WikilinkSuggestions
            suggestions={composer.suggestions}
            activeIndex={composer.activeIndex}
            onSelect={composer.accept}
          />
          <EditorToolbar onAction={composer.format} />
        </>
      ) : null}
    </View>
  );
}
