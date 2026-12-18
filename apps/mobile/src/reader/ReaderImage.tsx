import { useEffect, useState } from "react";
import { Image, Pressable, Text, View } from "react-native";

import { useTheme } from "../theme/ThemeProvider";

/**
 * Vault image in the reader. Mirrors `@md/ui` NotePreview's PreviewImage:
 * a bordered rounded image once it loads, and an italic alt-text stand-in
 * (dashed border, muted or destructive) while loading or after a failure.
 */
export function ReaderImage({
  src,
  alt,
  resolveImage,
  onOpen,
}: {
  src: string;
  alt: string;
  resolveImage(src: string): Promise<string>;
  onOpen(src: string, alt: string): void;
}) {
  const { theme } = useTheme();
  const [state, setState] = useState<{ src: string; uri: string | null; failed: boolean }>({
    src,
    uri: null,
    failed: false,
  });
  if (state.src !== src) {
    setState({ src, uri: null, failed: false });
  }
  const { uri, failed } = state.src === src ? state : { uri: null, failed: false };

  useEffect(() => {
    let cancelled = false;
    resolveImage(src)
      .then((resolved) => {
        if (!cancelled) setState({ src, uri: resolved, failed: false });
      })
      .catch(() => {
        if (!cancelled) setState({ src, uri: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [resolveImage, src]);

  const label = alt.trim() || src.split("/").pop() || src;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={`Open image ${label}`}
      onPress={() => onOpen(src, alt)}
      className="my-2 w-full"
    >
      {uri ? (
        <Image
          source={{ uri }}
          accessibilityLabel={label}
          style={{
            width: "100%",
            height: 220,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: theme.border,
          }}
          resizeMode="contain"
          onError={() =>
            setState((prev) => (prev.src === src ? { ...prev, uri: null, failed: true } : prev))
          }
        />
      ) : (
        <View
          className="rounded-md border border-dashed px-2 py-1"
          style={{
            borderColor: failed ? theme.destructive : theme.border,
            alignSelf: "flex-start",
          }}
        >
          <Text
            selectable
            className="font-ui text-sm italic"
            style={{ color: failed ? theme.destructive : theme["muted-foreground"] }}
          >
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}
