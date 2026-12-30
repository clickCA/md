import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";

import { AddFolderIcon } from "@solar-icons/react-native/linear/add-folder";
import { CloseIcon } from "@solar-icons/react-native/linear/close";
import { FilePlusIcon } from "@solar-icons/react-native/linear/file-plus";
import { FolderIcon } from "@solar-icons/react-native/linear/folder";
import { MoveToFolderIcon } from "@solar-icons/react-native/linear/move-to-folder";
import { PenIcon } from "@solar-icons/react-native/linear/pen";
import { TagIcon } from "@solar-icons/react-native/linear/tag";
import { TrashBinMinimalisticIcon } from "@solar-icons/react-native/linear/trash-bin-minimalistic";
import type { FileNode } from "@md/core";

import { useTheme } from "../theme/ThemeProvider";
import {
  DialogActions,
  DialogError,
  DialogLabel,
  DialogShell,
  DialogTitle,
  dialogInputClass,
} from "./DialogShell";

export type EntryAction =
  | "new-note"
  | "new-folder"
  | "rename"
  | "move"
  | "tags"
  | "delete";

/** Long-press-style action sheet for a note or folder row in the drawer. */
export function EntryActionsDialog({
  node,
  onClose,
  onAction,
}: {
  node: FileNode | null;
  onClose(): void;
  onAction(action: EntryAction): void;
}) {
  const { theme } = useTheme();
  const isFolder = node?.type === "folder";
  const title = node
    ? isFolder
      ? `Folder “${node.name}”`
      : `Note “${node.name.replace(/\.md$/i, "")}”`
    : "";

  const rows: { action: EntryAction; label: string; icon: ReactNode; danger?: boolean }[] = [];
  if (isFolder) {
    rows.push({
      action: "new-note",
      label: "New note here",
      icon: <FilePlusIcon color={theme.foreground} size={18} />,
    });
    rows.push({
      action: "new-folder",
      label: "New folder here",
      icon: <AddFolderIcon color={theme.foreground} size={18} />,
    });
  } else {
    rows.push({
      action: "tags",
      label: "Edit tags",
      icon: <TagIcon color={theme.foreground} size={18} />,
    });
  }
  rows.push(
    {
      action: "rename",
      label: "Rename",
      icon: <PenIcon color={theme.foreground} size={18} />,
    },
    {
      action: "move",
      label: "Move",
      icon: <MoveToFolderIcon color={theme.foreground} size={18} />,
    }
  );
  rows.push({
    action: "delete",
    label: "Delete",
    icon: <TrashBinMinimalisticIcon color={theme.destructive} size={18} />,
    danger: true,
  });

  return (
    <DialogShell
      open={node !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {node ? (
        <>
          <DialogTitle>{title}</DialogTitle>
          <Text className="mb-3 font-code text-[11px] text-muted-foreground" numberOfLines={2}>
            {node.path}
          </Text>
          <View className="gap-0.5">
            {rows.map((row) => (
              <Pressable
                key={row.action}
                accessibilityRole="button"
                accessibilityLabel={row.label}
                onPress={() => onAction(row.action)}
                className="h-11 flex-row items-center gap-3 rounded-lg px-2"
                style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
              >
                {row.icon}
                <Text
                  className={`font-ui-medium text-[14px] ${
                    row.danger ? "text-destructive" : "text-foreground"
                  }`}
                >
                  {row.label}
                </Text>
              </Pressable>
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            onPress={onClose}
            className="mt-3 h-11 items-center justify-center rounded-lg border border-border"
          >
            <Text className="font-ui-medium text-[14px] text-muted-foreground">Cancel</Text>
          </Pressable>
        </>
      ) : null}
    </DialogShell>
  );
}

/** Single-field form used for new folder, rename and similar prompts. */
export function NameDialog({
  open,
  title,
  label,
  initialValue,
  placeholder,
  confirmLabel,
  hint,
  error,
  busy = false,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  title: string;
  label: string;
  initialValue: string;
  placeholder?: string;
  confirmLabel: string;
  hint?: string;
  error: string | null;
  busy?: boolean;
  onCancel(): void;
  onSubmit(value: string): void;
}) {
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (open) setValue(initialValue);
  }, [open, initialValue]);

  const submit = () => {
    if (busy || !value.trim()) return;
    onSubmit(value);
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogTitle>{title}</DialogTitle>
      <DialogError message={error} />
      <DialogLabel>{label}</DialogLabel>
      <TextInput
        value={value}
        onChangeText={setValue}
        onSubmitEditing={submit}
        placeholder={placeholder}
        placeholderTextColor={undefined}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        returnKeyType="done"
        className={dialogInputClass}
      />
      {hint ? (
        <Text className="mb-1 font-ui text-[12px] leading-5 text-muted-foreground">{hint}</Text>
      ) : null}
      <DialogActions
        primaryLabel={confirmLabel}
        primaryDisabled={busy || !value.trim()}
        onPrimary={submit}
        onClose={onCancel}
      />
    </DialogShell>
  );
}

/** Destination picker for moving a note or folder. */
export function MoveDialog({
  node,
  currentParent,
  targets,
  error,
  busy = false,
  onCancel,
  onMove,
}: {
  node: FileNode | null;
  currentParent: string;
  targets: string[];
  error: string | null;
  busy?: boolean;
  onCancel(): void;
  onMove(destination: string): void;
}) {
  const { theme } = useTheme();
  const destinations = targets.filter((folder) => folder !== currentParent);
  const canMoveToRoot = currentParent !== "";

  return (
    <DialogShell
      open={node !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      {node ? (
        <>
          <DialogTitle>Move “{node.type === "folder" ? node.name : node.name.replace(/\.md$/i, "")}”</DialogTitle>
          <DialogError message={error} />
          <View className="mb-1 max-h-[300px]">
            <Text className="mb-1.5 font-ui-medium text-[12px] text-muted-foreground">
              Choose a destination folder
            </Text>
            {canMoveToRoot ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Move to vault root"
                disabled={busy}
                onPress={() => onMove("")}
                className="h-11 flex-row items-center gap-2.5 rounded-lg px-2"
                style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
              >
                <FolderIcon color={theme["muted-foreground"]} size={17} />
                <Text className="font-ui-medium text-[14px] text-foreground">
                  Vault root <Text className="font-ui text-[12px] text-muted-foreground">/</Text>
                </Text>
              </Pressable>
            ) : null}
            {destinations.map((folder) => (
              <Pressable
                key={folder}
                accessibilityRole="button"
                accessibilityLabel={`Move to ${folder}`}
                disabled={busy}
                onPress={() => onMove(folder)}
                className="h-11 flex-row items-center gap-2.5 rounded-lg px-2"
                style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
              >
                <FolderIcon color={theme["muted-foreground"]} size={17} />
                <Text
                  className="min-w-0 flex-1 font-ui-medium text-[14px] text-foreground"
                  numberOfLines={1}
                >
                  {folder}
                </Text>
              </Pressable>
            ))}
            {!canMoveToRoot && destinations.length === 0 ? (
              <Text className="px-2 py-3 font-ui text-[13px] leading-5 text-muted-foreground">
                There are no other folders yet. Create a folder first, then move this here.
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel move"
            onPress={onCancel}
            className="mt-3 h-11 items-center justify-center rounded-lg border border-border"
          >
            <Text className="font-ui-medium text-[14px] text-muted-foreground">Cancel</Text>
          </Pressable>
        </>
      ) : null}
    </DialogShell>
  );
}

/** Add/remove tags on the active note; changes write straight to the note. */
export function TagEditorDialog({
  open,
  noteTitle,
  tags,
  error,
  onCancel,
  onAdd,
  onRemove,
}: {
  open: boolean;
  noteTitle: string;
  tags: string[];
  error: string | null;
  onCancel(): void;
  onAdd(raw: string): Promise<boolean>;
  onRemove(tag: string): Promise<void> | void;
}) {
  const { theme } = useTheme();
  const [value, setValue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const busy = submitting || removing !== null;

  useEffect(() => {
    if (open) {
      setValue("");
      setRemoving(null);
    }
  }, [open]);

  const submit = async () => {
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    setSubmitting(true);
    try {
      const ok = await onAdd(trimmed);
      if (ok) setValue("");
    } finally {
      setSubmitting(false);
    }
  };

  const remove = async (tag: string) => {
    if (busy) return;
    setRemoving(tag);
    try {
      await onRemove(tag);
    } finally {
      setRemoving(null);
    }
  };

  return (
    <DialogShell
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogTitle>Tags</DialogTitle>
      <Text className="mb-3 font-code text-[11px] text-muted-foreground" numberOfLines={1}>
        {noteTitle}
      </Text>
      <DialogError message={error} />
      {tags.length === 0 ? (
        <Text className="mb-3 font-ui text-[13px] leading-5 text-muted-foreground">
          No tags on this note yet. Add one below — for example ideas or project/alpha.
        </Text>
      ) : (
        <View className="mb-3 gap-1.5">
          {tags.map((tag) => (
            <View
              key={tag}
              className="h-10 flex-row items-center justify-between rounded-lg border border-border bg-background pl-3 pr-1"
            >
              <Text className="min-w-0 flex-1 font-code text-[13px] text-foreground" numberOfLines={1}>
                #{tag}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove tag ${tag}`}
                disabled={busy}
                accessibilityState={{ disabled: busy }}
                onPress={() => void remove(tag)}
                className="h-9 w-9 items-center justify-center rounded-lg"
                style={({ pressed }) => [pressed && { backgroundColor: theme.accent }]}
              >
                <CloseIcon color={theme["muted-foreground"]} size={17} />
              </Pressable>
            </View>
          ))}
        </View>
      )}
      <DialogLabel>add tag</DialogLabel>
      <TextInput
        value={value}
        onChangeText={setValue}
        onSubmitEditing={() => void submit()}
        editable={!busy}
        placeholder="ideas or project/alpha"
        accessibilityLabel="New tag"
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        returnKeyType="done"
        className={dialogInputClass}
      />
      <Text className="font-ui text-[12px] leading-5 text-muted-foreground">
        Tags are saved as #tag at the end of the note, so they travel with your Markdown files.
      </Text>
      <DialogActions
        primaryLabel="Add tag"
        primaryDisabled={busy || !value.trim()}
        onPrimary={() => void submit()}
        onClose={onCancel}
      />
    </DialogShell>
  );
}
