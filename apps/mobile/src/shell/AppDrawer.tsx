/* oxlint-disable react/immutability, react/refs -- Reanimated shared values
   are mutated in gesture worklets and effects by design; the React Compiler
   checks in oxlint cannot see that worklet callbacks run off the render
   thread, so the `.value` writes/reads below are intentional. */
import { useEffect, useRef, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { EDGE_ZONE_PX, ENGAGE_SLOP_PX, resist, snapTargetX, springConfigFor } from "./drawerMath";
import { useRegisterOverlay } from "./OverlayStackProvider";
import { useTheme } from "../theme/ThemeProvider";

/**
 * Product drawer (#141, promoted from the #129 spike): the WebView
 * drawer's gesture rules re-expressed with
 * `react-native-gesture-handler` + Reanimated, animations entirely on
 * the UI thread (shared values, no JS-thread layout in the drag loop).
 *
 * - Drag on the panel body → follows the finger 1:1, rubber-bands past
 *   both settled edges, snaps by release velocity then position
 *   (`drawerMath`). Vertical pulls fail the pan (`failOffsetY`), so a
 *   `ScrollView` inside the panel keeps native vertical scrolling.
 * - A pull started within the left 28px edge zone (drawer closed) reveals
 *   the panel live, one-to-one with the finger, then snaps the same way.
 * - Programmatic open/close (header button, scrim tap, system back via
 *   the overlay stack) springs with the same open/close curves, reusing
 *   the fling velocity when a gesture's settle flips the `open` prop.
 * - A haptic tick fires when a settle actually lands (spring completion
 *   callback) — the `expo-haptics` replacement for the deleted Tauri
 *   haptics. Cancelled springs (re-grabbed mid-flight) never tick.
 *
 * While open the drawer registers with the overlay stack, so system
 * back closes it (or any overlay opened later, first). The panel stays
 * mounted off-screen when closed (translateX = -width) so the edge
 * pull never races a mount. The edge strip starts below the header row
 * (safe-area top + header height) so the menu button stays tappable;
 * touches in the strip never reach the content beneath, which is the
 * trade a real drawer also makes.
 */
export function AppDrawer({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const drawerWidth = Math.min(windowWidth * 0.85, 320);

  // System back closes the drawer while it is the topmost overlay.
  useRegisterOverlay("drawer", open, () => onOpenChange(false));

  const translateX = useSharedValue(-drawerWidth);
  const widthSV = useSharedValue(drawerWidth);
  const startXSV = useSharedValue(0);
  // Velocity of a gesture settle whose prop flip should carry the fling
  // into the programmatic animation (mirrors the WebView drawer's
  // releaseVelRef) so the effect below doesn't restart the spring cold.
  const releaseVelocityRef = useRef(0);
  // Last state a completed spring settled into, so the mount-time spring
  // to the already-closed position (and width-change re-springs) don't
  // tick; only a real open/close transition landing ticks.
  const lastSettledOpenRef = useRef(open);

  useEffect(() => {
    widthSV.value = drawerWidth;
  }, [drawerWidth, widthSV]);

  const notifySettled = (isOpen: boolean) => {
    if (lastSettledOpenRef.current === isOpen) return;
    lastSettledOpenRef.current = isOpen;
    // Haptics are best-effort (unsupported on some devices/emulators).
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  };

  // Programmatic open/close (and prop flips caused by a gesture settle).
  useEffect(() => {
    const target = open ? 0 : -drawerWidth;
    const velocity = releaseVelocityRef.current;
    releaseVelocityRef.current = 0;
    const isOpen = target === 0;
    translateX.value = withSpring(target, springConfigFor(target, velocity), (finished) => {
      "worklet";
      if (finished) runOnJS(notifySettled)(isOpen);
    });
  }, [open, drawerWidth, translateX]);

  const noteGestureSettle = (isOpen: boolean, velocityX: number) => {
    releaseVelocityRef.current = velocityX;
    onOpenChange(isOpen);
  };

  const settleOnUI = (velocityX: number) => {
    "worklet";
    const width = widthSV.value;
    const target = snapTargetX(translateX.value, velocityX, width);
    const isOpen = target === 0;
    translateX.value = withSpring(target, springConfigFor(target, velocityX), (finished) => {
      "worklet";
      if (finished) runOnJS(notifySettled)(isOpen);
    });
    runOnJS(noteGestureSettle)(target === 0, velocityX);
  };

  const panelPan = Gesture.Pan()
    .activeOffsetX([-ENGAGE_SLOP_PX, ENGAGE_SLOP_PX])
    .failOffsetY([-12, 12])
    .onBegin(() => {
      "worklet";
      cancelAnimation(translateX);
      startXSV.value = translateX.value;
    })
    .onUpdate((event) => {
      "worklet";
      translateX.value = resist(startXSV.value + event.translationX, widthSV.value);
    })
    .onEnd((event) => {
      "worklet";
      settleOnUI(event.velocityX);
    });

  const edgePan = Gesture.Pan()
    .activeOffsetX(ENGAGE_SLOP_PX)
    .failOffsetY([-12, 12])
    .onBegin(() => {
      "worklet";
      cancelAnimation(translateX);
      startXSV.value = translateX.value;
    })
    .onUpdate((event) => {
      "worklet";
      translateX.value = resist(startXSV.value + event.translationX, widthSV.value);
    })
    .onEnd((event) => {
      "worklet";
      settleOnUI(event.velocityX);
    });

  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const scrimStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-widthSV.value, 0], [0, 0.8]),
  }));

  return (
    <View style={{ position: "absolute", inset: 0 }} pointerEvents="box-none">
      {/* Scrim: dims content in step with the panel; tap closes.
          `bg-background/80` on web, so the theme background at 80%. */}
      <Animated.View
        style={[{ position: "absolute", inset: 0, backgroundColor: theme.background }, scrimStyle]}
        pointerEvents={open ? "auto" : "none"}
      >
        <Pressable
          style={{ flex: 1 }}
          accessibilityRole="button"
          accessibilityLabel="Close drawer"
          onPress={() => onOpenChange(false)}
        />
      </Animated.View>

      {/* Panel: off-screen (translateX = -width) while closed. */}
      <GestureDetector gesture={panelPan}>
        <Animated.View
          style={[
            {
              position: "absolute",
              top: 0,
              bottom: 0,
              left: 0,
              width: drawerWidth,
            },
            panelStyle,
          ]}
        >
          {children}
        </Animated.View>
      </GestureDetector>

      {/* Left-edge pull zone, only while closed (the open panel owns taps). */}
      {!open ? (
        <GestureDetector gesture={edgePan}>
          <View
            style={{
              position: "absolute",
              bottom: 0,
              left: 0,
              width: EDGE_ZONE_PX,
              // Below the header row (safe-area top + its h-11 height)
              // so the menu button in the top-left stays tappable.
              top: insets.top + 44,
            }}
          />
        </GestureDetector>
      ) : null}
    </View>
  );
}
