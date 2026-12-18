export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 8;
export const DOUBLE_TAP_ZOOM = 2.5;
export const FIT_EPSILON = 0.02;
export const SWIPE_CLOSE_DISTANCE_PX = 120;
export const SWIPE_CLOSE_VELOCITY_PX_PER_S = 800;

export interface ImageTransform {
  scale: number;
  translateX: number;
  translateY: number;
}

export function clampZoom(scale: number): number {
  "worklet";
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

export function isAtFitScale(scale: number): boolean {
  "worklet";
  "worklet";
  return Math.abs(scale - 1) <= FIT_EPSILON;
}

/**
 * Zoom keeping the point under (focalX, focalY) stationary. Focal offsets
 * are relative to the image centre (stage centre when content-fitted).
 */
export function zoomAroundFocal(
  transform: ImageTransform,
  targetScale: number,
  focalX: number,
  focalY: number,
): ImageTransform {
  "worklet";
  const scale = clampZoom(targetScale);
  const ratio = scale / transform.scale;
  return {
    scale,
    translateX: focalX - (focalX - transform.translateX) * ratio,
    translateY: focalY - (focalY - transform.translateY) * ratio,
  };
}

export function doubleTapTargetScale(scale: number): number {
  "worklet";
  return isAtFitScale(scale) ? DOUBLE_TAP_ZOOM : 1;
}

export function shouldCloseOnSwipeEnd(
  scale: number,
  translationY: number,
  velocityY: number,
): boolean {
  if (!isAtFitScale(scale)) return false;
  return (
    Math.abs(translationY) >= SWIPE_CLOSE_DISTANCE_PX ||
    Math.abs(velocityY) >= SWIPE_CLOSE_VELOCITY_PX_PER_S
  );
}
