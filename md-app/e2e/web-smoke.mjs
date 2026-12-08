// End-to-end smoke test for the web build: boot the built PWA in Chromium,
// create a vault from the landing UI, and assert it lands in OPFS/localStorage.
// Self-contained: starts `vite preview` itself.
//
//   node e2e/web-smoke.mjs        (after `pnpm build:web`; also `make web-smoke`)
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const PORT = 4179;
const URL_ = `http://localhost:${PORT}`;
const appDir = new URL("..", import.meta.url).pathname;

const server = spawn(
  "pnpm",
  [
    "exec",
    "vite",
    "preview",
    "--config",
    "vite.web.config.ts",
    "--port",
    String(PORT),
    "--strictPort",
  ],
  { cwd: appDir, stdio: "ignore" },
);

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL_)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("vite preview did not start");
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

  await page.goto(URL_, { waitUntil: "networkidle" });
  assert.equal(await page.locator("#root > *").count(), 1, "app mounts");
  await page.getByText("Create new vault").click();

  await page.getByPlaceholder("My notes").fill("smoke");
  // The modal's inert backdrop covers pointer events; dispatch the handler.
  await page
    .getByRole("button", { name: /^create vault$/i })
    .last()
    .evaluate((el) => el.click());
  await page.waitForTimeout(900);

  const text = await page.locator("body").innerText();
  assert.match(text, /smoke/, "workspace opened for the new vault");
  const stored = await page.evaluate(() => localStorage.getItem("md.web.vaults"));
  assert.match(stored ?? "", /"dir":"\/vaults\/smoke"/, "vault registered");

  // Core user journey: create a note, type into the editor, and check the
  // plain Markdown file actually landed in OPFS (700 ms save debounce).
  await page
    .getByRole("button", { name: /new note/i })
    .first()
    .click();
  await page.locator(".cm-content").click();
  await page.keyboard.type("hello web vault");
  await page.waitForTimeout(1200);

  const saved = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const vaults = await root.getDirectoryHandle("vaults");
    const vault = await vaults.getDirectoryHandle("smoke");
    const file = await vault.getFileHandle("Untitled 1.md");
    return (await file.getFile()).text();
  });
  assert.match(saved, /hello web vault/, "typed text persisted as a Markdown file");

  // Reload: the last vault reopens from storage and the note is listed.
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  const reopened = await page.locator("body").innerText();
  assert.match(reopened, /Untitled 1/, "vault and note survive a reload");
  assert.deepEqual(errors, [], "no page or console errors");
  console.log("web smoke: ok (vault + note persisted to OPFS, reload reopens it)");
} finally {
  await browser?.close();
  server.kill();
}
