import * as Haptics from "expo-haptics";

/**
 * Best-effort haptics for the shell, replacing the deleted Tauri
 * haptics plugin (see docs/adr/2026-12-08-mobile-feel.md): a light
 * impact when a drawer gesture/springs settle. Every call is
 * fire-and-forget and failures — no native module (Jest, web), a
 * device without haptics, a rejected promise — are swallowed so
 * feedback can never break the gesture it confirms.
 */
export function tickOnDrawerSettle(): void {
  try {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  } catch {
    // Synchronous failure (e.g. the native module is absent): the
    // drawer already settled; the tick is purely decorative.
  }
}
