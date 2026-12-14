/**
 * `.quireignore` exclusions for the web backend — a TypeScript port of
 * `apps/core/vault-core/src/exclude.rs` (same rule semantics: last match wins,
 * `!` negates, trailing `/` is dir-only, a pattern containing `/` is
 * anchored at the vault root, `*`/`?` within a segment, `**` whole
 * segment). Glob matching is DP-based (no exponential backtracking).
 */

export interface ExclusionRule {
  pattern: string[];
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
}

function globMatch(pat: string, text: string): boolean {
  const p: string[] = [...pat].filter((c, i, a) => !(c === "*" && a[i - 1] === "*"));
  const t = [...text];
  // prev[j] = pattern-so-far matches text[..j]; empty pattern matches empty only.
  let prev: boolean[] = Array.from({ length: t.length + 1 }, (_, j) => j === 0);
  for (const pc of p) {
    const curr: boolean[] = Array.from({ length: t.length + 1 }, () => false);
    curr[0] = prev[0] && pc === "*";
    for (let j = 1; j <= t.length; j++) {
      curr[j] =
        pc === "*"
          ? curr[j - 1] || prev[j]
          : pc === "?"
            ? prev[j - 1]
            : prev[j - 1] && t[j - 1] === pc;
    }
    prev = curr;
  }
  return prev[t.length];
}

function matchFrom(
  pat: string[],
  path: string[],
  dirOnly: boolean,
  memo: Map<string, boolean>,
  pi: number,
  si: number,
): boolean {
  const key = `${pi}:${si}`;
  const hit = memo.get(key);
  if (hit !== undefined) return hit;
  let result: boolean;
  const seg = pat[pi];
  if (seg === undefined) {
    result = dirOnly ? si < path.length : true;
  } else if (seg === "**") {
    result = false;
    for (let k = si; k <= path.length && !result; k++) {
      result = matchFrom(pat, path, dirOnly, memo, pi + 1, k);
    }
  } else {
    result =
      si < path.length &&
      globMatch(seg, path[si]) &&
      matchFrom(pat, path, dirOnly, memo, pi + 1, si + 1);
  }
  memo.set(key, result);
  return result;
}

function ruleMatches(rule: ExclusionRule, segs: string[]): boolean {
  if (rule.pattern.length === 0 || segs.length === 0) return false;
  const starts = rule.anchored ? [0] : segs.map((_, i) => i);
  return starts.some((s) => matchFrom(rule.pattern, segs.slice(s), rule.dirOnly, new Map(), 0, 0));
}

export class Exclusions {
  private constructor(private readonly rules: ExclusionRule[]) {}

  static parse(text: string): Exclusions {
    const rules: ExclusionRule[] = [];
    for (const rawLine of text.split("\n")) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      let body = line;
      let negated = false;
      if (body.startsWith("!")) {
        negated = true;
        body = body.slice(1);
      }
      let dirOnly = false;
      if (body.endsWith("/")) {
        dirOnly = true;
        body = body.slice(0, -1);
      }
      const anchored = body.includes("/");
      const pattern = body.split("/").filter((s) => s.length > 0);
      if (pattern.length > 0) rules.push({ pattern, negated, dirOnly, anchored });
    }
    return new Exclusions(rules);
  }

  static empty(): Exclusions {
    return new Exclusions([]);
  }

  isEmpty(): boolean {
    return this.rules.length === 0;
  }

  isExcluded(rel: string): boolean {
    const segs = rel.split("/").filter(Boolean);
    let excluded = false;
    for (const rule of this.rules) {
      if (ruleMatches(rule, segs)) excluded = !rule.negated;
    }
    return excluded;
  }
}
