import { useCallback } from "react";

import { useLocalSearchParams, useRouter } from "expo-router";

import { defaultInsertImageDeps, insertImageFromPicker } from "../src/image/insertImage";
import { NoteReader } from "../src/reader/NoteReader";
import { registerMobileSharedHosts } from "../src/lib/sharedHost";
import { usePreferences } from "../src/settings/PreferencesProvider";

registerMobileSharedHosts();

export default function NoteRoute() {
  const params = useLocalSearchParams<{ path: string; dir?: string; line?: string }>();
  const router = useRouter();
  const { preferences } = usePreferences();
  const path = typeof params.path === "string" ? params.path : "";
  const dirParam = typeof params.dir === "string" && params.dir ? params.dir : undefined;
  const line = typeof params.line === "string" ? Number(params.line) : undefined;

  const onBack = useCallback(() => router.back(), [router]);
  const onOpenNote = useCallback(
    (target: string, dir: string) => {
      router.push({ pathname: "/note", params: { path: target, dir } });
    },
    [router],
  );
  const onOpenImage = useCallback(
    (src: string, alt: string, dir: string) => {
      router.push({ pathname: "/image", params: { src, alt, dir } });
    },
    [router],
  );
  const onOpenSource = useCallback(
    (source: string, sourceLine: number, dir: string) => {
      router.push({
        pathname: "/note",
        params: { path: source, dir, line: String(sourceLine) },
      });
    },
    [router],
  );
  const onOpenHistory = useCallback(
    (target: string, dir: string) => {
      router.push({ pathname: "/history", params: { path: target, dir } });
    },
    [router],
  );
  const onEdit = useCallback(
    (target: string, dir: string) => {
      router.push({ pathname: "/editor", params: dir ? { path: target, dir } : { path: target } });
    },
    [router],
  );

  const onInsertImage = useCallback(async (): Promise<string | null> => {
    const inserted = await insertImageFromPicker(defaultInsertImageDeps, { dir: dirParam });
    return inserted?.markdown ?? null;
  }, [dirParam]);

  return (
    <NoteReader
      path={path}
      dirParam={dirParam}
      targetLine={line !== undefined && Number.isFinite(line) && line > 0 ? line : undefined}
      typography={preferences.reader}
      onBack={onBack}
      onOpenNote={onOpenNote}
      onOpenImage={onOpenImage}
      onOpenSource={onOpenSource}
      onInsertImage={onInsertImage}
      onOpenHistory={onOpenHistory}
      onEdit={onEdit}
    />
  );
}
