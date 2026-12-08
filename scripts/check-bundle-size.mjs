#!/usr/bin/env node
// Bundle budget for the Tauri frontend (run after `make build-js`).
//
// The startup chunk is what every app launch pays for; deferred chunks are
// only paid when their surface opens. Budgets are deliberately loose enough
// to allow real features but tight enough that an accidental eager import
// (the classic regression: importing a heavy panel at the top of App) fails
// the build instead of quietly shipping.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const KiB = 1024;
const ENTRY_BUDGET = 600 * KiB; // index-*.js: loaded on every boot
const CHUNK_BUDGET = 600 * KiB; // any single deferred chunk
const TOTAL_BUDGET = 2600 * KiB; // all JS (every lazy language mode included)

const dir = new URL("../md-app/dist/assets/", import.meta.url).pathname;
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".js"))
  .map((f) => ({ name: f, size: statSync(join(dir, f)).size }))
  .sort((a, b) => b.size - a.size);

if (files.length === 0) {
  console.error("bundle-check: no JS assets in md-app/dist/assets — run `make build-js` first");
  process.exit(1);
}

const failures = [];
const entry = files.find((f) => f.name.startsWith("index-"));
if (!entry) failures.push("no entry chunk (index-*.js) found");
else if (entry.size > ENTRY_BUDGET)
  failures.push(`entry ${entry.name} is ${(entry.size / KiB).toFixed(1)} KiB > ${ENTRY_BUDGET / KiB} KiB`);

for (const f of files) {
  if (f.size > CHUNK_BUDGET)
    failures.push(`chunk ${f.name} is ${(f.size / KiB).toFixed(1)} KiB > ${CHUNK_BUDGET / KiB} KiB`);
}

const total = files.reduce((n, f) => n + f.size, 0);
if (total > TOTAL_BUDGET)
  failures.push(`total JS is ${(total / KiB).toFixed(1)} KiB > ${TOTAL_BUDGET / KiB} KiB`);

const top = files.slice(0, 5).map((f) => `  ${(f.size / KiB).toFixed(1).padStart(8)} KiB  ${f.name}`);
console.log(`bundle-check: ${files.length} JS assets, ${(total / KiB).toFixed(1)} KiB total`);
console.log(`largest:\n${top.join("\n")}`);

if (failures.length) {
  console.error("\nbundle budget exceeded:");
  for (const f of failures) console.error(`  - ${f}`);
  console.error(
    "\nFix: code-split the offending import (React.lazy + Suspense) rather than raising the budget.",
  );
  process.exit(1);
}
console.log("bundle-check: ok");
