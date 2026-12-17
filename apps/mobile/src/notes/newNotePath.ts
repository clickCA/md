/** First free `Untitled*.md` path, so "New note" never shadows an existing note. */
export function newNotePath(notes: readonly string[]): string {
  const taken = new Set(notes);
  if (!taken.has("Untitled.md")) return "Untitled.md";
  for (let n = 2; ; n++) {
    const path = `Untitled ${n}.md`;
    if (!taken.has(path)) return path;
  }
}
