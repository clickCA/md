import type { VaultErrorPayload } from "../lib/ipc";
import { decodeSafe, normalizeVaultPath } from "../reader/links";

export function mimeOf(src: string): string {
  const clean = src.split(/[?#]/)[0].toLowerCase();
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".jpg") || clean.endsWith(".jpeg")) return "image/jpeg";
  if (clean.endsWith(".gif")) return "image/gif";
  if (clean.endsWith(".svg")) return "image/svg+xml";
  if (clean.endsWith(".webp")) return "image/webp";
  if (clean.endsWith(".avif")) return "image/avif";
  if (clean.endsWith(".bmp")) return "image/bmp";
  return "application/octet-stream";
}

export function isExternalImage(src: string): boolean {
  return /^(https?:|data:|blob:)/i.test(src);
}

/** Vault-relative path for `src`, or null when it escapes the vault or is empty. */
export function normalizeImagePath(src: string): string | null {
  const decoded = decodeSafe(src.trim()).split(/[?#]/)[0];
  return normalizeVaultPath(decoded);
}

export function imageLabel(src: string, alt: string): string {
  if (alt.trim()) return alt.trim();
  const clean = decodeSafe(src).split(/[?#]/)[0];
  return clean.split("/").pop() || src;
}

export interface ReadFileBytesDeps {
  readFileBytes(dir: string, path: string): Promise<string>;
}

export async function resolveVaultImageUri(
  deps: ReadFileBytesDeps,
  dir: string,
  src: string,
): Promise<string> {
  if (isExternalImage(src)) return src;
  const path = normalizeImagePath(src);
  if (!path) {
    throw {
      code: "path-escape",
      message: `Image path escapes the vault: ${src}`,
    } satisfies VaultErrorPayload;
  }
  const bytes = await deps.readFileBytes(dir, path);
  return `data:${mimeOf(path)};base64,${bytes}`;
}
