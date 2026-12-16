import { useState } from "react";
import { View } from "react-native";

import { WebView } from "react-native-webview";
import type { WebViewMessageEvent } from "react-native-webview";

import { buildCodeMirrorHtml } from "./codeMirrorHtml";
import type { EditorProps } from "./Editor.types";

/**
 * WebView prototype (a): an isolated CodeMirror 6 page inside a
 * native screen — the native header/toolbar live outside the
 * WebView (see `app/editor-spike.tsx`), only the document surface
 * is web content. `hideKeyboardAccessoryView` drops the iOS
 * accessory bar and `keyboardDisplayRequiresUserAction={false}`
 * lets the host focus the editor programmatically (both are iOS
 * props, accepted-and-ignored on Android). The host remounts this
 * per note/mode switch (key prop) because the document is baked
 * into the page HTML.
 */
export interface WebEditorProps extends EditorProps {
  dark: boolean;
  /** Spike instrumentation: CodeMirror posted `ready`. */
  onReadySpike?(webViewTimestampMs: number): void;
  /** Spike instrumentation: page load ended (RN side). */
  onLoadEndSpike?(): void;
  /** Spike instrumentation: CodeMirror/page error message. */
  onErrorSpike?(message: string): void;
}

type WebMessage =
  | { type: "change"; value: string; start: number; end: number; t: number }
  | { type: "selection"; start: number; end: number; t: number }
  | { type: "ready"; t: number }
  | { type: "error"; message: string };

function parseMessage(raw: string): WebMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const m = parsed as Record<string, unknown>;
    if (m.type === "change" && typeof m.value === "string") {
      return {
        type: "change",
        value: m.value,
        start: typeof m.start === "number" ? m.start : 0,
        end: typeof m.end === "number" ? m.end : 0,
        t: typeof m.t === "number" ? m.t : 0,
      };
    }
    if (m.type === "selection") {
      return {
        type: "selection",
        start: typeof m.start === "number" ? m.start : 0,
        end: typeof m.end === "number" ? m.end : 0,
        t: typeof m.t === "number" ? m.t : 0,
      };
    }
    if (m.type === "ready") return { type: "ready", t: typeof m.t === "number" ? m.t : 0 };
    if (m.type === "error") return { type: "error", message: String(m.message ?? "unknown") };
    return null;
  } catch {
    return null;
  }
}

export function WebEditor(props: WebEditorProps) {
  // Bake the document once at mount: the host passes the live
  // (controlled) value back in on every keystroke, and a changed
  // `source.html` would reload the page mid-typing.
  const [html] = useState(() => buildCodeMirrorHtml(props.value, props.dark));
  const handleMessage = (event: WebViewMessageEvent) => {
    const message = parseMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === "change") {
      props.onChange(message.value, { start: message.start, end: message.end });
    } else if (message.type === "selection") {
      props.onSelectionChange?.({ start: message.start, end: message.end });
    } else if (message.type === "ready") {
      props.onReadySpike?.(message.t);
    } else {
      props.onErrorSpike?.(message.message);
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <WebView
        accessibilityLabel="WebView editor (CodeMirror prototype)"
        // Android: lets `adb`/`chrome://inspect` observe the page
        // (react-native-webview 14 `webviewDebuggingEnabled`).
        webviewDebuggingEnabled
        builtInZoomControls={false}
        domStorageEnabled
        hideKeyboardAccessoryView
        javaScriptEnabled
        keyboardDisplayRequiresUserAction={false}
        onError={(event) => props.onErrorSpike?.(event.nativeEvent.description)}
        onLoadEnd={() => props.onLoadEndSpike?.()}
        onMessage={handleMessage}
        originWhitelist={["*"]}
        scrollEventThrottle={16}
        source={{ html }}
        style={{ flex: 1 }}
      />
    </View>
  );
}
