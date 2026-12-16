/* oxlint-disable react/immutability, react/refs -- Reanimated shared values
   are mutated in gesture worklets and effects by design; the React Compiler
   checks in oxlint cannot see that worklet callbacks run off the render
   thread, so the `.value` writes/reads below are intentional. */
import { useEffect, useRef, type ReactNode } from "react";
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

import { EDGE_ZONE_PX, ENGAGE_SLOP_PX, resist, snapTargetX, springConfigFor } from "./drawerMath";

/**
 * Spike drawer for #129: the WebView drawer's gesture rules re-expressed
 * with `react-native-gesture-handler` + Reanimated, animations entirely on
 * the UI thread (shared values, no JS-thread layout in the drag loop).
 *
 * - Drag on the panel body → follows the finger, rubber-bands past both
 *   settled edges, snaps by release velocity then position (`drawerMath`).
 * - A pull started within the left 28px edge zone (drawer closed) reveals
 *   the panel live, one-to-one with the finger, then snaps the same way.
 * - Programmatic open/close (header button, scrim tap, system back via the
 *   screen's BackHandler) springs with the same open/close curves, reusing
 *   the fling velocity when a gesture's settle flips the `open` prop.
 *
 * The panel stays mounted off-screen when closed (translateX = -width);
 * production (#141) may unmount it, but for the spike always-mounted keeps
 * the edge pull free of mount races. The edge strip starts below the
 * header row so the menu button stays tappable; touches in the strip
 * never reach the list, which is the trade a real drawer also makes.
 */
export function ShellDrawer({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const drawerWidth = Math.min(windowWidth * 0.85, 320);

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

  // Programmatic open/close (and prop flips caused by a gesture settle).
  useEffect(() => {
    const target = open ? 0 : -drawerWidth;
    const velocity = releaseVelocityRef.current;
    releaseVelocityRef.current = 0;
    translateX.value = withSpring(target, springConfigFor(target, velocity));
  }, [open, drawerWidth, translateX]);

  const noteGestureSettle = (isOpen: boolean, velocityX: number) => {
    releaseVelocityRef.current = velocityX;
    onOpenChange(isOpen);
  };

  const settleOnUI = (velocityX: number) => {
    "worklet";
    const width = widthSV.value;
    const target = snapTargetX(translateX.value, velocityX, width);
    translateX.value = withSpring(target, springConfigFor(target, velocityX));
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
              top: 64,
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
