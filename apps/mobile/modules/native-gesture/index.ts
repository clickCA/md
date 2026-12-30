import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * Android-only helper from modules/native-gesture. iOS returns null: there is
 * no system edge-back gesture to yield to, so the JS swipe handlers are enough.
 */
interface NativeGestureModule {
  excludeLeftEdgeFromBackGesture(enabled: boolean): boolean;
}

const NativeGesture = requireOptionalNativeModule<NativeGestureModule>('NativeGesture');

/**
 * Ask Android to stop treating left-edge swipes as system back, so the
 * sidebar can be dragged open from the edge. No-op on other platforms.
 */
export function setLeftEdgeSwipeExclusion(enabled: boolean): void {
  NativeGesture?.excludeLeftEdgeFromBackGesture(enabled);
}
