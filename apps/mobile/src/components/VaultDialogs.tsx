import { useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";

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
} from "./DialogShell";
import { Button, FieldInput, IconButton } from "./ui";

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
    rows.push(
      { action: "new-note", label: "New note here", icon: <FilePlusIcon color={theme.foreground} size={18} /> },
      { action: "new-folder", label: "New folder here", icon: <AddFolderIcon color={theme.foreground} size={18} /> },
    );
  } else {
    rows.push({ action: "tags", label: "Edit tags", icon: <TagIcon color={theme.foreground} size={18} /> });
  }
  rows.push(
    { action: "rename", label: "Rename", icon: <PenIcon color={theme.foreground} size={18} /> },
    { action: "move", label: "Move", icon: <MoveToFolderIcon color={theme.foreground} size={18} /> },
    { action: "delete", label: "Delete", icon: <TrashBinMinimalisticIcon color={theme.destructive} size={18} />, danger: true },
  );

  return (
    <DialogShell open={node !== null} onClose={onClose}>
      {node ? (
        <>
          <DialogTitle>{title}</DialogTitle>
          <Text className="mb-3 font-code text-[11px] text-muted-foreground" numberOfLines={2}>
            {node.path}
          </Text>
          <View className="gap-0.5">
            {rows.map((row) => (
              <Button key={row.action} label={row.label} variant="ghost" pressed="accent"
                icon={row.icon} onPress={() => onAction(row.action)}
                className="h-11 justify-start gap-3 px-2" textClassName="font-ui-medium text-[14px]"
                toneClass={row.danger ? "text-destructive" : "text-foreground"} />
            ))}
          </View>
          <Button label="Cancel" variant="ghost" onPress={onClose}
            className="mt-3 h-11 justify-center border border-border"
            textClassName="font-ui-medium text-[14px]" toneClass="text-muted-foreground" />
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
    <DialogShell open={open} onClose={onCancel}>
      <DialogTitle>{title}</DialogTitle>
      <DialogError message={error} />
      <DialogLabel>{label}</DialogLabel>
      <FieldInput label={label} placeholder={placeholder} value={value} onChangeText={setValue}
        onSubmitEditing={submit} autoFocus returnKeyType="done" placeholderTextColor={undefined} />
      <DialogActions primaryLabel={confirmLabel} primaryDisabled={busy || !value.trim()}
        onPrimary={submit} onClose={onCancel} />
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
    <DialogShell open={node !== null} onClose={onCancel}>
      {node ? (
        <>
          <DialogTitle>Move “{node.type === "folder" ? node.name : node.name.replace(/\.md$/i, "")}”</DialogTitle>
          <DialogError message={error} />
          <View className="mb-1 max-h-[300px]">
            <Text className="mb-1.5 font-ui-medium text-[12px] text-muted-foreground">Choose a destination folder</Text>
            {canMoveToRoot ? (
              <Button
                label={<>Vault root <Text className="font-ui text-[12px] text-muted-foreground">/</Text></>}
                accessibilityLabel="Move to vault root" variant="ghost" pressed="accent"
                icon={<FolderIcon color={theme["muted-foreground"]} size={17} />} disabled={busy}
                disabledOpacity="" onPress={() => onMove("")} className="h-11 justify-start gap-2.5 px-2"
                textClassName="font-ui-medium text-[14px]" />
            ) : null}
            {destinations.map((folder) => (
              <Button key={folder} label={folder} accessibilityLabel={`Move to ${folder}`}
                variant="ghost" pressed="accent" disabled={busy} disabledOpacity=""
                icon={<FolderIcon color={theme["muted-foreground"]} size={17} />}
                onPress={() => onMove(folder)} className="h-11 justify-start gap-2.5 px-2"
                textClassName="min-w-0 flex-1 font-ui-medium text-[14px]" numberOfLines={1} />
            ))}
            {!canMoveToRoot && destinations.length === 0 ? (
              <Text className="px-2 py-3 font-ui text-[13px] leading-5 text-muted-foreground">
                There are no other folders yet. Create a folder first, then move this here.
              </Text>
            ) : null}
          </View>
          <Button label="Cancel" accessibilityLabel="Cancel move" variant="ghost" onPress={onCancel}
            className="mt-3 h-11 justify-center border border-border"
            textClassName="font-ui-medium text-[14px]" toneClass="text-muted-foreground" />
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
    <DialogShell open={open} onClose={onCancel}>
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
            <View key={tag}
              className="h-10 flex-row items-center justify-between rounded-lg border border-border bg-background pl-3 pr-1">
              <Text className="min-w-0 flex-1 font-code text-[13px] text-foreground" numberOfLines={1}>
                #{tag}
              </Text>
              <IconButton label={`Remove tag ${tag}`} disabled={busy}
                accessibilityState={{ disabled: busy }} onPress={() => void remove(tag)}
                className="h-9 w-9 items-center justify-center rounded-lg">
                <CloseIcon color={theme["muted-foreground"]} size={17} />
              </IconButton>
            </View>
          ))}
        </View>
      )}
      <DialogLabel>add tag</DialogLabel>
      <FieldInput label="New tag" placeholder="ideas or project/alpha" value={value}
        onChangeText={setValue} onSubmitEditing={() => void submit()} editable={!busy}
        autoFocus returnKeyType="done" placeholderTextColor={undefined} />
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
