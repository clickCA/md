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
import { _android as android } from "playwright";

export const APP_ID = process.env.MD_APP_ID ?? "com.clickca.md";
export const ACTIVITY = `${APP_ID}/.MainActivity`;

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

/** Attach to the running app's webview. Close `device` when done. */
export async function connect() {
  const [device] = await android.devices();
  if (!device) throw new Error("no Android device/emulator connected");
  const webview = await device.webView({ pkg: APP_ID });
  const page = await webview.page();
  page.setDefaultTimeout(20_000);
  return { device, page };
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
