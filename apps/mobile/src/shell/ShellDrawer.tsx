/* oxlint-disable react/immutability, react/refs -- Reanimated shared values
   are mutated in gesture worklets and effects by design; the React Compiler
   checks in oxlint cannot see that worklet callbacks run off the render
   thread, so the `.value` writes/reads below are intentional. */
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EDGE_ZONE_PX, ENGAGE_SLOP_PX, resist, snapTargetX, springConfigFor } from "./drawerMath";
import { tickOnDrawerSettle } from "./haptics";
import { useBackClose } from "./OverlayStackProvider";

/**
 * The product drawer (#141, promoted from the #129 spike — the spike
 * route drives this same component): the WebView drawer's gesture rules
 * re-expressed with `react-native-gesture-handler` + Reanimated,
 * animations entirely on the UI thread (shared values, no JS-thread
 * layout in the drag loop).
 *
 * - Drag on the panel body → follows the finger 1:1, rubber-bands past
 *   both settled edges, snaps by release velocity then position
 *   (`drawerMath`, spring params from `@md/shared`'s `spring.ts` family:
 *   open ~2% overshoot, close near-critical).
 * - A pull started within the left 28px edge zone (drawer closed) reveals
 *   the panel live, one-to-one with the finger, then snaps the same way.
 * - Programmatic open/close (header button, scrim tap, system back via
 *   `useBackClose` below) springs with the same open/close curves,
 *   reusing the fling velocity when a gesture's settle flips the prop.
 * - A light haptic tick fires when a settle spring actually finishes
 *   (`haptics.ts`); a spring replaced by a newer animation reports
 *   `finished=false` and stays silent, so each settle ticks once.
 *
 * Vertical scrolling inside the panel stays native: both pans fail on
 * a clearly vertical move (`failOffsetY`), handing the touch to the
 * drawer's own ScrollView instead of grabbing it.
 *
 * The panel stays mounted off-screen when closed (translateX = -width)
 * so the edge pull never races a mount; it is removed from the
 * accessibility tree while closed. The edge strip starts at
 * `edgeStripTop` (default: below the status bar) so callers can tuck
 * it under their header row and keep the menu button tappable;
 * touches in the strip never reach the page beneath, which is the
 * trade a real drawer also makes.
 */
export function ShellDrawer({
  open,
  onOpenChange,
  edgeStripTop,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Y the left-edge pull strip starts at; defaults to the safe-area top inset. */
  edgeStripTop?: number;
  children: ReactNode;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const drawerWidth = Math.min(windowWidth * 0.85, 320);

  // System back closes the open drawer through the root overlay stack
  // (topmost overlay first; the app only exits when nothing is open).
  useBackClose(open, () => onOpenChange(false));

  const translateX = useSharedValue(-drawerWidth);
  const widthSV = useSharedValue(drawerWidth);
  const startXSV = useSharedValue(0);
  // Velocity of a gesture settle whose prop flip should carry the fling
  // into the programmatic animation (mirrors the WebView drawer's
  // releaseVelRef) so the effect below doesn't restart the spring cold.
  const releaseVelocityRef = useRef(0);

  useEffect(() => {
    widthSV.value = drawerWidth;
  }, [drawerWidth, widthSV]);

  const hapticTick = useCallback(() => {
    tickOnDrawerSettle();
  }, []);

  // Tick only on a spring that runs to completion: a spring replaced
  // mid-flight (gesture grab, prop-flip restart) finishes=false.
  const onSpringFinishedOnUI = useCallback(
    (finished?: boolean) => {
      "worklet";
      if (finished) {
        runOnJS(hapticTick)();
      }
    },
    [hapticTick],
  );

  // Programmatic open/close (and prop flips caused by a gesture settle).
  useEffect(() => {
    const target = open ? 0 : -drawerWidth;
    const velocity = releaseVelocityRef.current;
    releaseVelocityRef.current = 0;
    translateX.value = withSpring(target, springConfigFor(target, velocity), onSpringFinishedOnUI);
  }, [open, drawerWidth, translateX, onSpringFinishedOnUI]);

  const noteGestureSettle = (isOpen: boolean, velocityX: number) => {
    releaseVelocityRef.current = velocityX;
    onOpenChange(isOpen);
  };

  const settleOnUI = (velocityX: number) => {
    "worklet";
    const width = widthSV.value;
    const target = snapTargetX(translateX.value, velocityX, width);
    translateX.value = withSpring(target, springConfigFor(target, velocityX), onSpringFinishedOnUI);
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
    opacity: interpolate(translateX.value, [-widthSV.value, 0], [0, 1]),
  }));

  return (
    <View style={{ position: "absolute", inset: 0 }} pointerEvents="box-none">
      {/* Scrim: dims content in step with the panel; tap closes. */}
      <Animated.View
        style={[{ position: "absolute", inset: 0, backgroundColor: "#000000" }, scrimStyle]}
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
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? "auto" : "no-hide-descendants"}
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
              top: edgeStripTop ?? insets.top,
              bottom: 0,
              left: 0,
              width: EDGE_ZONE_PX,
            }}
          />
        </GestureDetector>
      ) : null}
    </View>
  );
}
