import type { NativeGitPort } from './port';
import { resolveWikiTarget } from './wikilinks';

export interface OrphanScanResult {
  totalAssets: number;
  referencedAssets: string[];
  orphanedAssets: string[];
}

const WIKI_EMBED_REGEX = /!\[\[([^[\]|]+)(?:\|[^[\]]+)?\]\]/g;
const STANDARD_IMAGE_REGEX = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const EXTERNAL_URL_REGEX = /^(https?:|data:|asset:|blob:)/i;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Scans every Markdown note for image references (`![[diagram.webp]]` and
 * `![alt](assets/.../diagram.webp)`) and reports unreferenced files under
 * `assets/`. Read-only: deletion is a separate, explicit step.
 */
export async function findOrphanedAssets(
  git: Pick<NativeGitPort, 'listAllPaths' | 'readFile'>
): Promise<OrphanScanResult> {
  const allPaths = await git.listAllPaths();

  const markdownPaths = allPaths.filter((path) => path.toLowerCase().endsWith('.md'));
  const assetPaths = allPaths.filter(
    (path) => path.startsWith('assets/') && !path.endsWith('/.gitkeep')
  );

  const referenced = new Set<string>();

  for (const markdownPath of markdownPaths) {
    const content = await git.readFile(markdownPath);

    for (const match of content.matchAll(WIKI_EMBED_REGEX)) {
      const target = match[1]?.trim();
      if (!target) continue;
      const resolved = resolveWikiTarget(target, assetPaths);
      if (resolved) referenced.add(resolved);
    }

    for (const match of content.matchAll(STANDARD_IMAGE_REGEX)) {
      const rawUrl = match[1]?.trim();
      if (!rawUrl || EXTERNAL_URL_REGEX.test(rawUrl)) continue;
      const cleaned = safeDecode(rawUrl).replace(/^\.?\//, '');
      const resolved = resolveWikiTarget(cleaned, assetPaths);
      if (resolved) referenced.add(resolved);
    }
  }

  const orphanedAssets = assetPaths.filter((asset) => !referenced.has(asset));

  return {
    totalAssets: assetPaths.length,
    referencedAssets: Array.from(referenced),
    orphanedAssets,
  };
}

/**
 * Deletes the selected orphaned assets from the working tree. Guarded so it
 * can only ever remove files inside `assets/`.
 */
export async function pruneOrphanedAssets(
  git: Pick<NativeGitPort, 'deletePath'>,
  pathsToDelete: string[]
): Promise<number> {
  let deletedCount = 0;
  for (const assetPath of pathsToDelete) {
    if (!assetPath.startsWith('assets/')) continue;
    await git.deletePath(assetPath);
    deletedCount++;
  }
  return deletedCount;
}
