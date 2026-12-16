export type LinkAction =
  | { type: "note"; path: string; target: string }
  | { type: "external"; url: string }
  | { type: "image"; src: string }
  | { type: "anchor"; href: string }
  | { type: "unresolved"; target: string }
  | { type: "ignore" };

export interface LinkPressContext {
  fromPath: string;
  notes: string[];
  openNote(path: string): void;
  openExternal(url: string): void;
  openImage(src: string): void;
  onUnresolved?(target: string): void;
}

export function decodeSafe(value: string): string {
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizeVaultPath(path: string): string | null {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.length > 0 ? parts.join("/") : null;
}

export function parseLinkTarget(raw: string): string {
  return decodeSafe(raw).split("|")[0].split("#")[0].trim();
}

export function isImageRef(src: string): boolean {
  return /\.(png|jpe?g|gif|svg|webp|avif|bmp)$/i.test(src.split(/[?#]/)[0]);
}

export function isExternalHref(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("#wiki:");
}

function withMd(target: string): string {
  return target.endsWith(".md") ? target : `${target}.md`;
}

export function resolveNoteTarget(
  raw: string,
  fromPath: string | null,
  notes: string[],
): string | null {
  const target = parseLinkTarget(raw);
  if (!target) return null;
  const clean = target.replace(/^\.\//, "");
  const candidates: string[] = [];
  if (fromPath) {
    const base = fromPath.split("/").slice(0, -1).join("/");
    for (const candidate of [clean, withMd(clean)]) {
      const joined = normalizeVaultPath(base ? `${base}/${candidate}` : candidate);
      if (joined) candidates.push(joined);
    }
  }
  for (const candidate of [clean, withMd(clean)]) {
    const normalized = normalizeVaultPath(candidate);
    if (normalized) candidates.push(normalized);
  }
  const pathSet = new Set(notes);
  for (const candidate of candidates) {
    if (pathSet.has(candidate)) return candidate;
  }
  const suffixHits = notes.filter((path) =>
    candidates.some((candidate) => path.endsWith(`/${candidate}`)),
  );
  if (suffixHits.length === 1) return suffixHits[0];
  const title = clean.replace(/\.md$/, "").split("/").pop() ?? "";
  const titleHits = notes.filter(
    (path) => (path.split("/").pop() ?? "").replace(/\.md$/, "") === title,
  );
  return titleHits.length === 1 ? titleHits[0] : null;
}

export function classifyHref(href: string, fromPath: string, notes: string[]): LinkAction {
  const trimmed = href.trim();
  if (!trimmed) return { type: "ignore" };
  if (trimmed.startsWith("#wiki:")) {
    const inner = decodeSafe(trimmed.slice("#wiki:".length));
    const path = resolveNoteTarget(inner, fromPath, notes);
    const target = parseLinkTarget(inner);
    return path ? { type: "note", path, target } : { type: "unresolved", target: target || inner };
  }
  if (trimmed.startsWith("#")) return { type: "anchor", href: trimmed };
  if (isExternalHref(trimmed)) return { type: "external", url: trimmed };
  const target = parseLinkTarget(trimmed.replace(/^<|>$/g, ""));
  if (!target) return { type: "ignore" };
  if (isImageRef(target)) return { type: "image", src: target };
  const path = resolveNoteTarget(target, fromPath, notes);
  return path ? { type: "note", path, target } : { type: "unresolved", target };
}

export function handleLinkPress(href: string, ctx: LinkPressContext): LinkAction {
  const action = classifyHref(href, ctx.fromPath, ctx.notes);
  switch (action.type) {
    case "note":
      ctx.openNote(action.path);
      break;
    case "external":
      ctx.openExternal(action.url);
      break;
    case "image":
      ctx.openImage(action.src);
      break;
    case "unresolved":
      ctx.onUnresolved?.(action.target);
      break;
    default:
      break;
  }
  return action;
}
