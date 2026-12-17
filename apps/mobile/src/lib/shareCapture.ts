/**
 * Share-in capture (#152): `ACTION_SEND` text, Markdown and images
 * arrive via `expo-share-intent`; this module maps them to a draft,
 * keeps the draft in a pending store until the capture sheet handles
 * it (cold start: the intent can land before any UI is ready), and
 * writes it through the engine's stateless `note_write`/`save_image`
 * (path containment stays in vault-core).
 */
import { vaultIpc, type VaultIpc } from "./ipc";

export interface ShareFileLike {
  path?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
}

export interface ShareIntentLike {
  text?: string | null;
  webUrl?: string | null;
  type?: string | null;
  files?: ShareFileLike[] | null;
  meta?: { title?: string | null } | null;
}

export interface SharedImage {
  uri: string;
  mimeType: string;
  fileName: string;
}

export interface ShareDraft {
  text: string | null;
  title: string | null;
  images: SharedImage[];
  /** Suggested vault-relative note path. */
  path: string;
}

/** The text worth saving: shared text, else the extracted URL. */
export function extractSharedText(intent: ShareIntentLike): string | null {
  const text = intent.text?.trim();
  if (text) return intent.text as string;
  const url = intent.webUrl?.trim();
  return url ? url : null;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** `20261216-103045` in local time — sortable, filesystem-safe. */
export function shareTimestamp(date: Date): string {
  return (
    `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}` +
    `-${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`
  );
}

/**
 * Slug from the share title or the text's first line: lowercase
 * ASCII words joined by `-`, capped, falling back to `share`.
 * Path separators and `..` can never survive (words only).
 */
export function slugifyShareTitle(title: string | undefined, text: string): string {
  const source = title?.trim() || text.split("\n").find((line) => line.trim()) || "";
  const words = source
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .match(/[a-z0-9]+/g);
  if (!words || words.length === 0) return "share";
  return words.slice(0, 8).join("-").slice(0, 48);
}

/** Suggested vault-relative path: `inbox/share-<stamp>-<slug>.md`. */
export function suggestedSharePath(
  text: string,
  title?: string | null,
  now: Date = new Date(),
): string {
  return `inbox/share-${shareTimestamp(now)}-${slugifyShareTitle(title ?? undefined, text)}.md`;
}

const IMAGE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "gif",
  "heic",
  "heif",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "webp",
]);

function extensionOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /\.([a-z0-9]{1,5})$/i.exec(value.split(/[?#]/)[0]);
  return match ? match[1].toLowerCase() : null;
}

export function isImageShare(file: Pick<SharedImage, "mimeType" | "fileName" | "uri">): boolean {
  if (file.mimeType.toLowerCase().startsWith("image/")) return true;
  const ext = extensionOf(file.fileName) ?? extensionOf(file.uri);
  return ext !== null && IMAGE_EXTENSIONS.has(ext);
}

/** Extension for `save_image`; falls back to png for unknown images. */
export function shareImageExtension(
  image: Pick<SharedImage, "mimeType" | "fileName" | "uri">,
): string {
  const fromName = extensionOf(image.fileName) ?? extensionOf(image.uri);
  const fromMime = image.mimeType.toLowerCase().startsWith("image/")
    ? image.mimeType.slice("image/".length).replace(/\+.*$/, "")
    : null;
  const ext = fromName ?? fromMime;
  if (!ext || !/^[a-z0-9]{1,5}$/.test(ext)) return "png";
  return ext === "jpeg" ? "jpg" : ext;
}

export function shareImages(intent: ShareIntentLike): SharedImage[] {
  const images: SharedImage[] = [];
  for (const file of intent.files ?? []) {
    const uri = file.path?.trim();
    if (!uri) continue;
    const image: SharedImage = {
      uri,
      mimeType: file.mimeType ?? "",
      fileName: file.fileName ?? uri.split("/").pop() ?? "image",
    };
    if (isImageShare(image)) images.push(image);
  }
  return images;
}

/** Intent → draft; null when nothing capturable was shared. */
export function toShareDraft(intent: ShareIntentLike, now: Date = new Date()): ShareDraft | null {
  const text = extractSharedText(intent);
  const images = shareImages(intent);
  if (!text && images.length === 0) return null;
  const title = intent.meta?.title?.trim() || null;
  return {
    text,
    title,
    images,
    path: suggestedSharePath(text ?? images[0]?.fileName ?? "shared image", title, now),
  };
}

export interface PendingShare {
  draft: ShareDraft;
  signature: string;
}

export function shareSignature(draft: ShareDraft): string {
  return JSON.stringify([draft.text, draft.title, draft.images.map((image) => image.uri)]);
}

let pending: PendingShare | null = null;
const pendingListeners = new Set<() => void>();

function notifyPending(): void {
  for (const listener of pendingListeners) listener();
}

/**
 * Hold a draft until the capture sheet handles it. Re-delivery of the
 * same intent (activity recreation on rotation) is a no-op, so the
 * sheet never shows a duplicate capture.
 */
export function stagePendingShare(draft: ShareDraft): boolean {
  const signature = shareSignature(draft);
  if (pending?.signature === signature) return false;
  pending = { draft, signature };
  notifyPending();
  return true;
}

export function pendingShare(): PendingShare | null {
  return pending;
}

export function clearPendingShare(): void {
  if (!pending) return;
  pending = null;
  notifyPending();
}

export function subscribePendingShare(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => {
    pendingListeners.delete(listener);
  };
}

/** Folders offered by the capture sheet: root, inbox, and every note's parents. */
export function folderOptions(notes: string[]): string[] {
  const folders = new Set<string>(["", "inbox"]);
  for (const note of notes) {
    const parts = note.split("/");
    parts.pop();
    for (let depth = 1; depth <= parts.length; depth += 1) {
      folders.add(parts.slice(0, depth).join("/"));
    }
  }
  return [...folders].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
}

/** One path segment-safe note name (no directories, no `..`). */
export function sanitizeNoteName(name: string): string {
  const base = name.trim().replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = base
    .replace(/\.md$/i, "")
    .replace(/[^A-Za-z0-9._ -]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 80);
  return cleaned || "share";
}

/** Folder-relative note path; `folder` may be blank for the vault root. */
export function shareNotePath(folder: string, name: string): string {
  const cleanFolder = folder
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .join("/");
  const file = `${sanitizeNoteName(name)}.md`;
  return cleanFolder ? `${cleanFolder}/${file}` : file;
}

export function markdownImageLink(path: string, alt: string): string {
  const label = alt.replace(/[[\]]/g, "").trim();
  return `![${label}](<${path}>)`;
}

/** Note body: an H1 title when the sender gave one, the text, then images. */
export function shareNoteContent(
  text: string,
  title?: string | null,
  imageLinks: string[] = [],
): string {
  const parts: string[] = [];
  const trimmedTitle = title?.trim();
  if (trimmedTitle && !text.includes(trimmedTitle)) parts.push(`# ${trimmedTitle}`);
  if (text.trim()) parts.push(text);
  parts.push(...imageLinks);
  return parts.join("\n\n");
}

export interface SaveSharedTextDeps {
  ipc: Pick<VaultIpc, "invoke" | "defaultVaultDir">;
}

/**
 * Write shared text as a note and resolve with its vault-relative
 * path. `path` defaults to a timestamped inbox name; an explicit
 * path (the capture sheet's editable filename) must be a bare
 * `.md` name or an `inbox/…` path — containment is still enforced
 * by the engine underneath.
 */
export async function saveSharedText(
  deps: SaveSharedTextDeps,
  text: string,
  options: { title?: string | null; path?: string; now?: Date } = {},
): Promise<string> {
  const path = options.path?.trim() || suggestedSharePath(text, options.title, options.now);
  await deps.ipc.invoke("note_write", {
    dir: deps.ipc.defaultVaultDir(),
    path,
    content: shareNoteContent(text, options.title),
  });
  return path;
}

/** Real-deps binding used by the capture sheet. */
export function saveSharedTextDefault(
  text: string,
  options: { title?: string | null; path?: string; now?: Date } = {},
): Promise<string> {
  return saveSharedText({ ipc: vaultIpc }, text, options);
}

export interface SaveShareDeps {
  ipc: Pick<VaultIpc, "invoke" | "defaultVaultDir">;
  readFileBase64(uri: string): Promise<string>;
}

export interface SaveShareOptions {
  dir?: string;
  folder?: string;
  name?: string;
}

export interface SavedShare {
  path: string;
  images: string[];
}

/** Folder/name the sheet will write to, defaulting to the draft's suggestion. */
export function draftTarget(
  draft: ShareDraft,
  folder?: string,
  name?: string,
): { folder: string; name: string } {
  const parts = draft.path.split("/");
  const suggestedName = (parts.pop() ?? "share").replace(/\.md$/i, "");
  return {
    folder: folder !== undefined ? folder : parts.join("/"),
    name: name?.trim() || suggestedName,
  };
}

/**
 * Store every shared image via `save_image`, then write one note with
 * the text plus a Markdown link per image. Resolves with the note path
 * and the stored image paths.
 */
export async function saveShareDraft(
  deps: SaveShareDeps,
  draft: ShareDraft,
  options: SaveShareOptions = {},
): Promise<SavedShare> {
  const dir = options.dir?.trim() || deps.ipc.defaultVaultDir();
  const target = draftTarget(draft, options.folder, options.name);
  const path = shareNotePath(target.folder, target.name);
  const images: string[] = [];
  for (const image of draft.images) {
    const data = await deps.readFileBase64(image.uri);
    const saved = await deps.ipc.invoke<string>("save_image", {
      dir,
      data,
      ext: shareImageExtension(image),
    });
    images.push(saved);
  }
  const links = images.map((saved, index) =>
    markdownImageLink(saved, draft.images[index]?.fileName ?? "image"),
  );
  await deps.ipc.invoke("note_write", {
    dir,
    path,
    content: shareNoteContent(draft.text ?? "", draft.title, links),
  });
  return { path, images };
}

/** Read a shared file (file:// or a bare absolute path) as base64. */
export async function readSharedFileBase64(uri: string): Promise<string> {
  const url = /^[a-z][a-z0-9+.-]*:/i.test(uri) ? uri : `file://${uri}`;
  const response = await fetch(url);
  const blob = await response.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject({ code: "io", message: "Could not read shared file." });
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.readAsDataURL(blob);
  });
  const comma = dataUrl.indexOf(",");
  if (comma < 0) throw { code: "io", message: "Could not read shared file." };
  return dataUrl.slice(comma + 1);
}

export const defaultSaveShareDeps: SaveShareDeps = {
  ipc: vaultIpc,
  readFileBase64: readSharedFileBase64,
};

export function saveShareDraftDefault(
  draft: ShareDraft,
  options: SaveShareOptions = {},
): Promise<SavedShare> {
  return saveShareDraft(defaultSaveShareDeps, draft, options);
}
