export type CommandGroup = "navigation" | "note" | "vault";

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  group: CommandGroup;
  run: () => void | Promise<void>;
}

export const COMMAND_GROUP_ORDER: readonly CommandGroup[] = ["navigation", "note", "vault"];

export const COMMAND_GROUP_LABELS: Record<CommandGroup, string> = {
  navigation: "Navigation",
  note: "Note actions",
  vault: "Vault actions",
};

export interface CommandSection {
  group: CommandGroup;
  title: string;
  commands: PaletteCommand[];
}

/**
 * Subsequence match with a word-boundary and run bonus, mirroring the
 * desktop palette's "type a few letters of the command" feel. Returns
 * `null` when the query is not a subsequence of the text; an empty query
 * matches everything with score 0.
 */
export function fuzzyScore(text: string, query: string): number | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const haystack = text.toLowerCase();
  let score = 0;
  let from = 0;
  let streak = 0;
  for (const char of needle) {
    const at = haystack.indexOf(char, from);
    if (at === -1) return null;
    if (at === from && from > 0) {
      streak += 1;
      score += 4 + streak;
    } else {
      streak = 0;
      score += 1;
    }
    if (at === 0 || /[\s\-_/.]/.test(haystack[at - 1])) score += 3;
    from = at + 1;
  }
  // Shorter labels win ties ("New note" over "Open today's note").
  return score - haystack.length / 100;
}

export function filterCommands(commands: PaletteCommand[], query: string): PaletteCommand[] {
  return commands
    .map((command, order) => ({
      command,
      order,
      score: fuzzyScore(`${command.label} ${command.hint ?? ""}`, query),
    }))
    .filter((entry): entry is typeof entry & { score: number } => entry.score !== null)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((entry) => entry.command);
}

export function groupCommands(commands: PaletteCommand[]): CommandSection[] {
  return COMMAND_GROUP_ORDER.map((group) => ({
    group,
    title: COMMAND_GROUP_LABELS[group],
    commands: commands.filter((command) => command.group === group),
  })).filter((section) => section.commands.length > 0);
}
