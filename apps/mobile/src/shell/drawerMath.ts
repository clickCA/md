/**
 * Drawer motion parameters ported from the WebView-era drawer
 * (`packages/ui/src/components/quire/MobileDrawer.tsx`, backed by the
 * closed-form spring in `packages/shared/src/spring.ts`). Port the
 * parameters, not the pointer code (#129): the RN drawer drives a
 * Reanimated shared value with `withSpring`, whose config is the same
 * mass-1 damped oscillator (stiffness ωₙ², damping c = 2·ζ·ωₙ).
 *
 * Positions are the panel's translateX in px: 0 = open, -width = closed.
 */

export interface SpringParams {
  /** ωₙ², the undamped natural frequency squared (mass = 1). */
  stiffness: number;
  /** The damping coefficient c (mass = 1): 2·ζ·ωₙ. */
  damping: number;
  mass: number;
}

/** Open: light spring with a ~2% overshoot (lively, material-like). */
export const OPEN_SPRING: SpringParams = { stiffness: 780, damping: 44, mass: 1 };

/** Close: near-critical (ζ ≈ 1.07), so it lands fast without overshooting. */
export const CLOSE_SPRING: SpringParams = { stiffness: 900, damping: 64, mass: 1 };

/** Pulls started within this many px of the left edge open the drawer. */
export const EDGE_ZONE_PX = 28;
/** Horizontal movement past this before a touch grabs the gesture. */
export const ENGAGE_SLOP_PX = 8;
/** Release velocity (px/s) that forces a direction regardless of position. */
export const SNAP_VELOCITY_PX_PER_S = 320;
/** Release velocities beyond this are clamped before entering the spring. */
export const MAX_VEL_PX_PER_S = 4000;
/** Asymptote (px) of the rubber-band past the settled edges. */
export const MAX_OVERSHOOT_PX = 60;

/** Damping ratio ζ of a mass-normalised spring. */
export function dampingRatio(spring: SpringParams): number {
  return spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass));
}

/**
 * Theoretical percentage overshoot of an underdamped spring stepping to a
 * new target: exp(-πζ/√(1-ζ²)) · 100. For OPEN_SPRING this is ≈1.8%,
 * matching the ~2% the WebView drawer shipped with. Over- and critically
 * damped springs never overshoot.
 */
export function overshootPercent(spring: SpringParams): number {
  const zeta = dampingRatio(spring);
  if (zeta >= 1) return 0;
  return Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta)) * 100;
}

const clamp = (value: number, lo: number, hi: number) => {
  "worklet";
  return Math.min(hi, Math.max(lo, value));
};

/** Overscroll resistance past the settled edges (stiff, capped asymptote). */
export function rubberBand(pull: number): number {
  "worklet";
  return MAX_OVERSHOOT_PX * (1 - 1 / (pull / MAX_OVERSHOOT_PX + 1));
}

/** Fold a raw gesture offset into [-width, 0] with resistance past both edges. */
export function resist(raw: number, width: number): number {
  "worklet";
  if (raw < -width) return -width - rubberBand(-(raw + width));
  if (raw > 0) return rubberBand(raw);
  return raw;
}

/**
 * Where the panel settles after release: release velocity first
 * (|vx| > 320 px/s forces the direction), then position (past halfway
 * toward closed closes, otherwise opens).
 */
export function snapTargetX(position: number, velocityX: number, width: number): number {
  "worklet";
  if (velocityX > SNAP_VELOCITY_PX_PER_S) return 0;
  if (velocityX < -SNAP_VELOCITY_PX_PER_S) return -width;
  return position < -width / 2 ? -width : 0;
}

/** Reanimated `withSpring` config for a settle: open curve vs close curve. */
export function springConfigFor(
  targetX: number,
  velocityX: number,
): SpringParams & { velocity: number } {
  "worklet";
  const spring = targetX < 0 ? CLOSE_SPRING : OPEN_SPRING;
  return { ...spring, velocity: clamp(velocityX, -MAX_VEL_PX_PER_S, MAX_VEL_PX_PER_S) };
}
