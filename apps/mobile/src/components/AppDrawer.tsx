import { useEffect, useRef, type ReactNode } from "react";
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";

/**
 * Slide-in sidebar over the current screen: a dark scrim that fades in with
 * the panel, and a panel that slides in from the left edge, capped at 320px.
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
  const drawerWidth = Math.min(windowWidth * 0.85, 320);

  // 0 = closed, 1 = open; drives both translateX and the scrim opacity.
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [open, progress]);

  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-drawerWidth, 0],
  });
  const scrimOpacity = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.5],
  });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        pointerEvents={open ? "auto" : "none"}
        style={[StyleSheet.absoluteFill, { backgroundColor: "#000000", opacity: scrimOpacity }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close drawer"
          style={{ flex: 1 }}
          onPress={() => onOpenChange(false)}
        />
      </Animated.View>

      <Animated.View
        pointerEvents={open ? "auto" : "none"}
        className="bg-sidebar"
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          left: 0,
          width: drawerWidth,
          transform: [{ translateX }],
          elevation: 16,
          shadowColor: "#000000",
          shadowOpacity: 0.2,
          shadowRadius: 16,
          shadowOffset: { width: 4, height: 0 },
        }}
      >
        {children}
      </Animated.View>
    </View>
  );
}
