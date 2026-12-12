/**
 * Best-effort native haptics.
 *
 * The plugin is imported lazily and only on mobile: desktop has no motor and
 * the browser test environment has no Tauri transport. Every failure is
 * swallowed — feedback must never break the interaction that triggered it.
 */
import { isMobile } from "./platform";

type HapticsModule = typeof import("@tauri-apps/plugin-haptics");

let modulePromise: Promise<HapticsModule | null> | null = null;

function load(): Promise<HapticsModule | null> {
  if (!isMobile) return Promise.resolve(null);
  modulePromise ??= import("@tauri-apps/plugin-haptics").catch(() => null);
  return modulePromise;
}

/** Short tick for a discrete UI event (drawer snap, toggle). */
export async function impact(style: "light" | "medium" | "heavy" = "light"): Promise<void> {
  try {
    const haptics = await load();
    await haptics?.impactFeedback(style);
  } catch {
    /* no motor, no permission, or not a Tauri webview */
  }
}

/** Lighter tick for selection changes. */
export async function selection(): Promise<void> {
  try {
    const haptics = await load();
    await haptics?.selectionFeedback();
  } catch {
    /* best-effort */
  }
}
