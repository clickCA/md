import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  Animated,
  Easing,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderHandlers,
  type PanResponderGestureState,
} from "react-native";

import { setLeftEdgeSwipeExclusion } from "../../modules/native-gesture";

/** dp from the left edge where a rightward drag pulls the sidebar in. */
const EDGE_ZONE = 48;
/** Horizontal travel before a drag is claimed, so taps and vertical scrolls pass through. */
const DRAG_SLOP = 10;
const SETTLE_MS = 180;
/** px/ms fling speed that decides open or closed regardless of distance. */
const FLING_VELOCITY = 0.35;
/** Fraction of the drawer width an opening drag must cover on release. */
const OPEN_THRESHOLD = 0.35;
/** Fraction an open drawer must be dragged below on release to close. */
const CLOSE_THRESHOLD = 0.65;
const DRAWER_MAX_WIDTH = 320;
const DRAWER_WIDTH_RATIO = 0.85;
const SCRIM_OPACITY = 0.5;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/**
 * Pan responders for the sidebar drag gestures, shared by the workspace root
 * (edge swipe to open) and the drawer overlay (swipe to close). Both write to
 * the same `progress` value: 0 = closed, 1 = open.
 */
export function useDrawerGesture({
  open,
  progress,
  onOpenChange,
}: {
  open: boolean;
  progress: Animated.Value;
  onOpenChange: (open: boolean) => void;
}): { edgeHandlers: GestureResponderHandlers; closeHandlers: GestureResponderHandlers } {
  const { width: windowWidth } = useWindowDimensions();
  const drawerWidth = Math.min(windowWidth * DRAWER_WIDTH_RATIO, DRAWER_MAX_WIDTH);

  const dragOrigin = useRef(0);
  const dragWasOpen = useRef(false);
  const openRef = useRef(open);
  const onOpenChangeRef = useRef(onOpenChange);
  const drawerWidthRef = useRef(drawerWidth);
  openRef.current = open;
  onOpenChangeRef.current = onOpenChange;
  drawerWidthRef.current = drawerWidth;

  const settle = useCallback(
    (target: boolean) => {
      Animated.timing(progress, {
        toValue: target ? 1 : 0,
        duration: SETTLE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    },
    [progress],
  );

  const beginDrag = useCallback(() => {
    dragWasOpen.current = openRef.current;
    dragOrigin.current = openRef.current ? 1 : 0;
    progress.stopAnimation((value) => {
      dragOrigin.current = value;
    });
  }, [progress]);

  const dragBy = useCallback(
    (dx: number) => {
      progress.setValue(clamp01(dragOrigin.current + dx / drawerWidthRef.current));
    },
    [progress],
  );

  const finishDrag = useCallback(
    (shouldOpen: boolean) => {
      settle(shouldOpen);
      if (shouldOpen !== openRef.current) onOpenChangeRef.current(shouldOpen);
    },
    [settle],
  );

  const endDrag = useCallback(
    (g: PanResponderGestureState) => {
      const next = clamp01(dragOrigin.current + g.dx / drawerWidthRef.current);
      if (g.vx < -FLING_VELOCITY) finishDrag(false);
      else if (g.vx > FLING_VELOCITY) finishDrag(true);
      else if (dragWasOpen.current) finishDrag(next >= CLOSE_THRESHOLD);
      else finishDrag(next > OPEN_THRESHOLD);
    },
    [finishDrag],
  );

  // Rightward drag from the left edge opens a closed drawer. Claimed in the
  // capture phase so ordinary taps, long presses and vertical scrolling still
  // reach the content underneath. `gestureState.x0` is only filled in at
  // responder grant, so the touch-down position comes from pageX - dx.
  const edgeHandlers = useMemo<GestureResponderHandlers>(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponderCapture: (evt, g) =>
          !openRef.current &&
          evt.nativeEvent.pageX - g.dx <= EDGE_ZONE &&
          g.dx > DRAG_SLOP &&
          g.dx > Math.abs(g.dy) * 1.5,
        onPanResponderGrant: beginDrag,
        onPanResponderMove: (_evt, g) => dragBy(Math.max(0, g.dx)),
        onPanResponderRelease: (_evt, g) => endDrag(g),
        onPanResponderTerminate: () => finishDrag(false),
        onPanResponderTerminationRequest: () => false,
      }).panHandlers,
    [beginDrag, dragBy, endDrag, finishDrag],
  );

  // Leftward drag on the open panel or on the scrim slides the drawer closed.
  const closeHandlers = useMemo<GestureResponderHandlers>(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponderCapture: (_evt, g) =>
          openRef.current &&
          g.dx < -DRAG_SLOP &&
          -g.dx > Math.abs(g.dy) * 1.5,
        onPanResponderGrant: beginDrag,
        onPanResponderMove: (_evt, g) => dragBy(Math.min(0, g.dx)),
        onPanResponderRelease: (_evt, g) => endDrag(g),
        onPanResponderTerminate: () => finishDrag(true),
        onPanResponderTerminationRequest: () => false,
      }).panHandlers,
    [beginDrag, dragBy, endDrag, finishDrag],
  );

  return { edgeHandlers, closeHandlers };
}

/**
 * Slide-in sidebar over the current screen: a dark scrim that fades in with
 * the panel, and a panel that slides in from the left edge, capped at 320px.
 *
 * `progress` lives in the workspace because the workspace root also handles
 * the edge-swipe-to-open gesture (see `useDrawerGesture`). The controlled
 * `open` prop stays the source of truth for button taps, note picks and the
 * Android back button.
 */
export function AppDrawer({
  open,
  onOpenChange,
  progress,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 0 = closed, 1 = open; shared with `useDrawerGesture`. */
  progress: Animated.Value;
  /** Sidebar content. */
  children: ReactNode;
}) {
  const { width: windowWidth } = useWindowDimensions();
  const drawerWidth = Math.min(windowWidth * DRAWER_WIDTH_RATIO, DRAWER_MAX_WIDTH);

  // Android's back gesture owns the left screen edge unless the app excludes
  // it; ask for the exclusion while the drawer is mounted.
  useEffect(() => {
    setLeftEdgeSwipeExclusion(true);
    return () => setLeftEdgeSwipeExclusion(false);
  }, []);

  // Taps, note picks, the Android back button and parent state changes animate
  // here. Drags settle themselves and then update `open`.
  useEffect(() => {
    Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: SETTLE_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [open, progress]);

  const { closeHandlers } = useDrawerGesture({ open, progress, onOpenChange });

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-drawerWidth, 0],
  });
  const scrimOpacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, SCRIM_OPACITY],
  });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        pointerEvents={open ? "auto" : "none"}
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: "#000000", opacity: scrimOpacity },
        ]}
      >
        <View style={StyleSheet.absoluteFill} {...closeHandlers}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close drawer"
            style={{ flex: 1 }}
            onPress={() => onOpenChange(false)}
          />
        </View>
      </Animated.View>

      <Animated.View
        pointerEvents={open ? "auto" : "none"}
        className="bg-sidebar"
        {...closeHandlers}
        style={[
          styles.panel,
          {
            width: drawerWidth,
            transform: [{ translateX }],
          },
        ]}
      >
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    elevation: 16,
    shadowColor: "#000000",
    shadowOpacity: 0.2,
    shadowRadius: 16,
    shadowOffset: { width: 4, height: 0 },
  },
});
