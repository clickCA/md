/* oxlint-disable react/immutability, react/refs -- Reanimated shared values are mutated in gesture worklets by design. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Image as RNImage, Pressable, Text, View } from "react-native";

import { Image as ExpoImage } from "expo-image";
import { ImageOff, Maximize, X, ZoomIn, ZoomOut } from "lucide-react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { vaultIpc } from "../lib/ipc";
import { vaultManager } from "../lib/vaultManager";
import { useRegisterOverlay } from "../shell/OverlayStackProvider";
import { imageLabel, isExternalImage, resolveVaultImageUri } from "./imagePaths";
import {
  clampZoom,
  doubleTapTargetScale,
  isAtFitScale,
  shouldCloseOnSwipeEnd,
  zoomAroundFocal,
} from "./zoomMath";

export interface ImageViewerDeps {
  readFileBytes(dir: string, path: string): Promise<string>;
  resolveDir(): Promise<string | null>;
}

export const defaultImageViewerDeps: ImageViewerDeps = {
  readFileBytes: (dir, path) => vaultIpc.invoke<string>("read_file_bytes", { dir, path }),
  resolveDir: () => vaultManager.reopenLastVault(),
};

export function ImageViewer({
  src,
  alt = "",
  dir,
  onClose,
  deps = defaultImageViewerDeps,
}: {
  src: string;
  alt?: string;
  dir: string;
  onClose(): void;
  deps?: ImageViewerDeps;
}) {
  const insets = useSafeAreaInsets();
  useRegisterOverlay("image-viewer", true, onClose);

  const label = imageLabel(src, alt);
  const loadKey = `${dir}\0${src}`;
  const [state, setState] = useState({
    key: loadKey,
    uri: null as string | null,
    failed: false,
    expoFailed: false,
    rnFailed: false,
  });
  if (state.key !== loadKey) {
    setState({ key: loadKey, uri: null, failed: false, expoFailed: false, rnFailed: false });
  }
  const { uri, failed, expoFailed, rnFailed } =
    state.key === loadKey
      ? state
      : { uri: null, failed: false, expoFailed: false, rnFailed: false };

  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);
  const stageWidth = useSharedValue(0);
  const stageHeight = useSharedValue(0);

  useEffect(() => {
    let cancelled = false;
    cancelAnimation(scale);
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    scale.value = 1;
    translateX.value = 0;
    translateY.value = 0;
    if (!src.trim()) return;
    void (async () => {
      try {
        let resolvedDir = dir.trim();
        if (!resolvedDir && !isExternalImage(src)) {
          resolvedDir = (await deps.resolveDir()) ?? "";
        }
        if (cancelled) return;
        if (!resolvedDir && !isExternalImage(src)) throw new Error("No vault is open.");
        const resolved = await resolveVaultImageUri(deps, resolvedDir, src);
        if (!cancelled) {
          setState((prev) =>
            prev.key === loadKey ? { ...prev, uri: resolved, failed: false } : prev,
          );
        }
      } catch {
        if (!cancelled) {
          setState((prev) => (prev.key === loadKey ? { ...prev, uri: null, failed: true } : prev));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deps, dir, loadKey, src, scale, translateX, translateY]);

  const handleClose = () => onClose();

  const pinch = Gesture.Pinch()
    .onBegin(() => {
      "worklet";
      cancelAnimation(scale);
      savedScale.value = scale.value;
    })
    .onUpdate((event) => {
      "worklet";
      scale.value = clampZoom(savedScale.value * event.scale);
    })
    .onEnd(() => {
      "worklet";
      if (scale.value < 1) {
        scale.value = withSpring(1);
      }
    });

  const pan = Gesture.Pan()
    .onBegin(() => {
      "worklet";
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      savedTranslateX.value = translateX.value;
      savedTranslateY.value = translateY.value;
    })
    .onUpdate((event) => {
      "worklet";
      translateX.value = savedTranslateX.value + event.translationX;
      translateY.value = savedTranslateY.value + event.translationY;
    })
    .onEnd((event) => {
      "worklet";
      if (shouldCloseOnSwipeEnd(scale.value, event.translationY, event.velocityY)) {
        runOnJS(handleClose)();
      } else if (isAtFitScale(scale.value)) {
        translateX.value = withSpring(0);
        translateY.value = withSpring(0);
      }
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd((event) => {
      "worklet";
      const target = doubleTapTargetScale(scale.value);
      const next =
        target === 1
          ? { scale: 1, translateX: 0, translateY: 0 }
          : zoomAroundFocal(
              {
                scale: scale.value,
                translateX: translateX.value,
                translateY: translateY.value,
              },
              target,
              event.x - stageWidth.value / 2,
              event.y - stageHeight.value / 2,
            );
      scale.value = withSpring(next.scale);
      translateX.value = withSpring(next.translateX);
      translateY.value = withSpring(next.translateY);
    });

  const gesture = Gesture.Simultaneous(pinch, pan, doubleTap);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const zoomBy = useCallback(
    (factor: number) => {
      const next = zoomAroundFocal(
        { scale: scale.value, translateX: translateX.value, translateY: translateY.value },
        scale.value * factor,
        0,
        0,
      );
      scale.value = withSpring(next.scale);
      translateX.value = withSpring(next.translateX);
      translateY.value = withSpring(next.translateY);
    },
    [scale, translateX, translateY],
  );

  const resetZoom = useCallback(() => {
    scale.value = withSpring(1);
    translateX.value = withSpring(0);
    translateY.value = withSpring(0);
  }, [scale, translateX, translateY]);

  const showPlaceholder = failed || rnFailed || !src.trim();

  /* Chrome mirrors the web ImageViewer: a near-black overlay with white
     controls, a 48px header (label + close), the gesture stage, and a centered
     zoom toolbar. Gallery thumbs/nav and rotate stay desktop-only. */
  return (
    <View
      accessibilityLabel="Image viewer"
      className="flex-1"
      style={{
        backgroundColor: "rgba(0,0,0,0.85)",
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
      }}
    >
      <View className="h-12 shrink-0 flex-row items-center justify-between gap-3 px-4">
        <Text className="min-w-0 flex-1 font-ui text-sm text-white/90" numberOfLines={1}>
          {label}
        </Text>
        <ToolButton label="Back" onPress={handleClose}>
          <X color="rgba(255,255,255,0.75)" size={16} />
        </ToolButton>
      </View>

      {showPlaceholder ? (
        <View className="flex-1 items-center justify-center gap-2 px-6">
          <ImageOff color="rgba(255,255,255,0.6)" size={32} />
          <Text className="text-center font-ui text-sm text-white/60">
            {`Could not load ${label}`}
          </Text>
        </View>
      ) : uri ? (
        <GestureDetector gesture={gesture}>
          <Animated.View
            className="flex-1 overflow-hidden"
            style={animatedStyle}
            onLayout={(event) => {
              stageWidth.value = event.nativeEvent.layout.width;
              stageHeight.value = event.nativeEvent.layout.height;
            }}
          >
            {expoFailed ? (
              <RNImage
                source={{ uri }}
                accessibilityLabel={label}
                style={{ flex: 1, width: "100%", height: "100%" }}
                resizeMode="contain"
                onError={() =>
                  setState((prev) => (prev.key === loadKey ? { ...prev, rnFailed: true } : prev))
                }
              />
            ) : (
              <ExpoImage
                source={{ uri }}
                accessibilityLabel={label}
                contentFit="contain"
                style={{ flex: 1, width: "100%", height: "100%" }}
                onError={() =>
                  setState((prev) => (prev.key === loadKey ? { ...prev, expoFailed: true } : prev))
                }
              />
            )}
          </Animated.View>
        </GestureDetector>
      ) : (
        <View className="flex-1 items-center justify-center gap-3">
          <ActivityIndicator color="rgba(255,255,255,0.8)" />
          <Text className="font-ui text-sm text-white/60">Loading image…</Text>
        </View>
      )}

      <View className="shrink-0 items-center gap-1 py-2">
        <View className="flex-row items-center justify-center gap-1">
          <ToolButton label="Zoom out" onPress={() => zoomBy(1 / 1.25)}>
            <ZoomOut color="rgba(255,255,255,0.75)" size={16} />
          </ToolButton>
          <ToolButton label="Zoom in" onPress={() => zoomBy(1.25)}>
            <ZoomIn color="rgba(255,255,255,0.75)" size={16} />
          </ToolButton>
          <ToolButton label="Reset zoom" onPress={resetZoom}>
            <Maximize color="rgba(255,255,255,0.75)" size={16} />
          </ToolButton>
        </View>
        <Text className="font-ui text-[11px] text-white/50">Pinch or double-tap to zoom</Text>
      </View>
    </View>
  );
}

function ToolButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="h-8 w-8 items-center justify-center rounded-md"
      style={({ pressed }) => [pressed && { backgroundColor: "rgba(255,255,255,0.15)" }]}
    >
      {children}
    </Pressable>
  );
}
