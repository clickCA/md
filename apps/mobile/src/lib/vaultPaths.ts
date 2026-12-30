import { Directory, Paths } from "expo-file-system";

/** Native filesystem path for a vault folder inside the app's documents directory. */
export const nativePathFor = (folder: string): string =>
  new Directory(Paths.document, folder).uri.replace(/^file:\/\//, "");
