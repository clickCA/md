import { diffLines, diffStat, hunkHeader, type DiffRow } from "@md/shared";

export type DiffDisplayRow =
  | { kind: "hunk"; key: string; text: string }
  | {
      kind: "line";
      key: string;
      type: DiffRow["type"];
      text: string;
      oldNo: number | null;
      newNo: number | null;
      sign: "+" | "-" | " ";
    };

export interface RevisionDiff {
  rows: DiffDisplayRow[];
  additions: number;
  deletions: number;
}

/** Flattened hunk+line rows for a revision diffed against the current text. */
export function buildRevisionDiff(revisionText: string, currentText: string): RevisionDiff {
  const hunks = diffLines(revisionText, currentText);
  const stat = diffStat(hunks);
  const rows: DiffDisplayRow[] = [];
  hunks.forEach((hunk, hunkIndex) => {
    rows.push({ kind: "hunk", key: `hunk:${hunkIndex}`, text: hunkHeader(hunk) });
    hunk.rows.forEach((row, rowIndex) => {
      rows.push({
        kind: "line",
        key: `line:${hunkIndex}:${rowIndex}`,
        type: row.type,
        text: row.text,
        oldNo: row.oldNo,
        newNo: row.newNo,
        sign: row.type === "add" ? "+" : row.type === "del" ? "-" : " ",
      });
    });
  });
  return { rows, additions: stat.additions, deletions: stat.deletions };
}
