/**
 * Deterministic fake note rows for the shell-feel spike (#129). The issue
 * allows the `make bench BENCH_NOTES=2000` corpus or generated rows; rows
 * generated in JS keep the spike route self-contained (no vault/engine on
 * the measurement path), while matching the corpus shape: titled notes in
 * folders, an excerpt line, a recent-updated stamp and a file size.
 */

export interface BenchRow {
  id: string;
  title: string;
  folder: string;
  excerpt: string;
  updatedLabel: string;
  sizeKb: number;
}

const FOLDERS = ["notes", "journal", "projects", "reading", "inbox", "archive"] as const;

const TOPICS = [
  "Quicksort notes",
  "Meeting minutes",
  "Book club thread",
  "Trail plan",
  "Budget review",
  "Lecture capture",
  "Gardening log",
  "Release checklist",
  "Reading list",
  "Trip itinerary",
  "Recipe tests",
  "Refactor sketch",
  "Interview prep",
  "Garden journal",
  "Chapter outline",
  "Maintenance log",
  "Design review",
  "Weekly retro",
  "Study flashcards",
  "Photo captions",
  "Wishlist",
  "Incident notes",
  "Course syllabus",
  "Commonplace book",
] as const;

const pad = (value: number, length: number) => String(value).padStart(length, "0");

/** `count` stable rows (same input → same rows, e.g. for snapshot tests). */
export function generateBenchRows(count = 2000): BenchRow[] {
  const rows: BenchRow[] = [];
  for (let i = 0; i < count; i++) {
    const topic = TOPICS[i % TOPICS.length];
    const cycle = Math.floor(i / TOPICS.length);
    const folder = FOLDERS[i % FOLDERS.length];
    rows.push({
      id: `note-${pad(i + 1, 4)}`,
      title: `${topic} ${pad(cycle + 1, 2)}`,
      folder,
      excerpt: `Excerpt for ${topic.toLowerCase()} ${cycle + 1} — a deterministic bench row standing in for rendered note content.`,
      updatedLabel: `${pad(((i * 7) % 12) + 1, 2)}-${pad(((i * 11) % 28) + 1, 2)}`,
      sizeKb: 2 + ((i * 37) % 180),
    });
  }
  return rows;
}
