/**
 * Android e2e helpers for the real app (no mocks).
 *
 * The Tauri webview is opaque to UiAutomator (`uiautomator dump` shows a
 * single `WebView` node), so Maestro/Appium-style native drivers cannot see
 * or tap anything. Instead we attach to the debug webview over Chrome
 * DevTools Protocol through Playwright's Android API, and use adb only for
 * app lifecycle and for reading/writing the app-sandboxed vault (the debug
 * APK is debuggable, so `run-as` works).
 *
 * Requires: a booted emulator/device, `adb` on PATH, and a debuggable APK of
 * this app installed.
 */
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

export const APP_ID = process.env.MD_APP_ID ?? "com.clickca.md";
export const ACTIVITY = `${APP_ID}/.MainActivity`;
const CDP_PORT = Number(process.env.MD_E2E_CDP_PORT ?? 9222);

/** Run adb with the given argv; returns trimmed stdout. */
export function adb(...args) {
  return execFileSync("adb", args, { encoding: "utf8" }).trim();
}

/** Run adb keeping stdout byte-exact (file reads). */
function adbRaw(...args) {
  return execFileSync("adb", args, { encoding: "utf8" });
}

/** Single-quote for the device shell. */
export function shQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function forceStop() {
  adb("shell", "am", "force-stop", APP_ID);
}

/** Wipe app data (vaults, last-vault pref, localStorage) for a clean run. */
export function clearAppData() {
  forceStop();
  adb("shell", "pm", "clear", APP_ID);
}

export function launchApp() {
  adb("shell", "am", "start", "-W", "-n", ACTIVITY);
}

/**
 * Attach to the running app's webview over Chrome DevTools Protocol.
 *
 * Playwright's experimental `_android` discovery enumerates every
 * `webview_devtools_remote_*` socket on the device and hangs when another
 * app's WebView never answers. So do what its Android integration does
 * internally: forward our app's socket and connect with `noDefaults`
 * (Android WebView implements none of the browser-context defaults).
 */
export async function connect() {
  const pid = adb("shell", `pidof ${APP_ID}`).split(/\s+/)[0];
  if (!pid) throw new Error(`${APP_ID} is not running`);
  // Drop a forward left over from an earlier run: the app's devtools socket
  // name embeds its pid, so a stale mapping points at a dead socket.
  try {
    adb("forward", "--remove", `tcp:${CDP_PORT}`);
  } catch {
    /* nothing forwarded */
  }
  adb("forward", `tcp:${CDP_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  // The devtools socket appears a moment after the activity is drawn; retry
  // until it answers instead of racing the WebView startup.
  let browser;
  for (let attempt = 1; ; attempt++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`, {
        noDefaults: true,
      });
      break;
    } catch (e) {
      if (attempt >= 40) throw e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  const page = browser.contexts().flatMap((c) => c.pages())[0];
  if (!page) throw new Error("the app webview exposes no page");
  page.setDefaultTimeout(20_000);
  return { browser, page };
}

/** Path (inside app storage) of a sandboxed vault. */
export function vaultDir(name) {
  return `vaults/${name}`;
}

function runAs(command) {
  return adbRaw("shell", `run-as ${APP_ID} sh -c ${shQuote(command)}`);
}

export function readVaultFile(vaultName, relPath) {
  return runAs(`cat ${shQuote(`${vaultDir(vaultName)}/${relPath}`)}`);
}

export function listVaultFiles(vaultName) {
  return runAs(`find ${shQuote(vaultDir(vaultName))} -type f -not -path '*/.git/*'`)
    .split("\n")
    .filter(Boolean);
}

/** Overwrite a vault file as an "external editor" would (same uid). */
export function writeVaultFile(vaultName, relPath, content) {
  const target = `${vaultDir(vaultName)}/${relPath}`;
  execFileSync("adb", ["shell", `run-as ${APP_ID} sh -c ${shQuote(`cat > ${shQuote(target)}`)}`], {
    input: content,
  });
}

/** Create a vault through the mobile welcome screen and wait for the workspace. */
export async function createVault(page, name) {
  await page.getByRole("button", { name: "Create new vault" }).click();
  await page.getByPlaceholder("My notes").fill(name);
  await page.getByRole("button", { name: "Create vault" }).click();
  // Workspace is up once the editor shell offers the empty-state actions.
  await page.getByRole("button", { name: "New note" }).first().waitFor();
}

/** Create a note from the empty state and return its editor locator. */
export async function createNote(page) {
  await page.getByRole("button", { name: "New note" }).first().click();
  const editor = page.locator(".cm-content");
  await editor.waitFor();
  return editor;
}
