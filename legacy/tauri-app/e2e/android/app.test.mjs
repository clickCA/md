/**
 * Android e2e of the real app: the deployed WebView UI driving the real Rust
 * backend on a device/emulator. No mocks, no dev server.
 *
 * Run through `make android-e2e` (installs the debug APK and invokes
 * `node --test`). Requires a booted emulator/device and adb on PATH.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  clearAppData,
  connect,
  createNote,
  createVault,
  forceStop,
  launchApp,
  listVaultFiles,
  readVaultFile,
} from "./helpers.mjs";

const NOTE = "Untitled 1.md";

/** Fresh app data + a fresh vault; returns the vault name and a live page. */
async function freshApp(vaultName) {
  clearAppData();
  launchApp();
  const session = await connect();
  await createVault(session.page, vaultName);
  return session;
}

test(
  "vault → note → edit persists to disk and survives an app restart",
  { timeout: 180_000 },
  async (t) => {
    const vault = `e2e-persist-${Date.now()}`;
    let { browser, page } = await freshApp(vault);
    t.after(() => browser.close());

    const editor = await createNote(page);
    await editor.click();
    await page.keyboard.type("# Hello e2e\n\nwritten on android");
    // Autosave is debounced 700 ms after the last keystroke; give it margin.
    await page.waitForTimeout(1_500);

    const files = listVaultFiles(vault).map((p) => p.split("/").pop());
    assert.ok(files.includes(NOTE), `editor save wrote ${NOTE} to disk (saw: ${files.join(", ")})`);
    const saved = readVaultFile(vault, NOTE);
    assert.match(saved, /Hello e2e/);
    assert.match(saved, /written on android/);

    // Restart: last vault is remembered, note content is re-read from disk.
    await browser.close();
    forceStop();
    launchApp();
    ({ browser, page } = await connect());
    await page.getByRole("button", { name: "Show sidebar" }).click();
    await page.getByRole("button", { name: "Untitled 1" }).click();
    const reopened = page.locator(".cm-content");
    await reopened.waitFor();
    assert.match(await reopened.innerText(), /written on android/);
  },
);
