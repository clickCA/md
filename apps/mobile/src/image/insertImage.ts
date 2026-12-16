import * as ImagePicker from "expo-image-picker";

import { toVaultError, vaultIpc } from "../lib/ipc";
import { vaultManager } from "../lib/vaultManager";

export interface PickedPhoto {
  base64?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  uri?: string | null;
}

export interface InsertImageDeps {
  pickPhoto(): Promise<PickedPhoto | null>;
  saveImage(dir: string, dataBase64: string, ext: string): Promise<string>;
  resolveDir(): Promise<string | null>;
}

export interface InsertedImage {
  path: string;
  markdown: string;
  alt: string;
}

export function imageExtension(photo: PickedPhoto): string {
  const candidates = [
    photo.fileName?.includes(".") ? photo.fileName.split(".").pop() : null,
    photo.mimeType?.includes("/") ? photo.mimeType.split("/").pop() : null,
    photo.uri?.includes(".") ? photo.uri.split(/[?#]/)[0].split(".").pop() : null,
  ];
  for (const candidate of candidates) {
    const ext = candidate?.toLowerCase() ?? "";
    if (/^[a-z0-9]{1,5}$/.test(ext)) return ext === "jpeg" ? "jpg" : ext;
  }
  return "png";
}

export function markdownImageSnippet(path: string, alt: string): string {
  const label = alt.replace(/[[\]]/g, "").trim();
  return `![${label}](<${path}>)`;
}

function altFromPhoto(photo: PickedPhoto): string {
  const name = photo.fileName?.split("/").pop() ?? "";
  return name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
}

export async function insertImageFromPicker(
  deps: InsertImageDeps,
  options: { dir?: string; alt?: string } = {},
): Promise<InsertedImage | null> {
  const photo = await deps.pickPhoto();
  if (!photo) return null;
  if (!photo.base64) {
    throw { code: "invalid-input", message: "Picked image had no readable bytes." };
  }
  const dir = options.dir?.trim() || (await deps.resolveDir());
  if (!dir) {
    throw { code: "vault", message: "No vault is open." };
  }
  let path: string;
  try {
    path = await deps.saveImage(dir, photo.base64, imageExtension(photo));
  } catch (error) {
    throw toVaultError(error);
  }
  const alt = options.alt ?? altFromPhoto(photo);
  return { path, markdown: markdownImageSnippet(path, alt), alt };
}

async function pickPhotoFromLibrary(): Promise<PickedPhoto | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    base64: true,
    quality: 1,
  });
  if (result.canceled || result.assets.length === 0) return null;
  const asset = result.assets[0];
  return {
    base64: asset.base64,
    mimeType: asset.mimeType,
    fileName: asset.fileName,
    uri: asset.uri,
  };
}

export const defaultInsertImageDeps: InsertImageDeps = {
  pickPhoto: pickPhotoFromLibrary,
  saveImage: (dir, dataBase64, ext) =>
    vaultIpc.invoke<string>("save_image", { dir, data: dataBase64, ext }),
  resolveDir: () => vaultManager.reopenLastVault(),
};
