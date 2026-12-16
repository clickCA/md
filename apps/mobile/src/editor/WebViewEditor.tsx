import { useEffect, useRef } from "react";
import { View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import type { EditorProps } from "./types";
import { WEBVIEW_EDITOR_HTML } from "./webviewEditorHtml";

/**
 * Isolated-WebView editor prototype (#130, option a): CodeMirror 6 in
 * a `react-native-webview` inside the native screen (native header /
 * toolbar stay in RN; `hideKeyboardAccessoryView` kills the iOS
 * accessory bar, `keyboardDisplayRequiresUserAction={false}` lets
 * programmatic focus show the keyboard). Same `EditorProps` as the
 * native prototype — the spike screen swaps them without remounting
 * its own state.
 *
 * Bridge: full document + selection per change (see webviewEntry.ts).
 * External value changes are pushed in only when they differ from what
 * the WebView last reported, so typing never echoes back into itself.
 */
export function WebViewEditor({
  value,
  onChange,
  onSelectionChange,
  accessibilityLabel,
}: EditorProps) {
  const webViewRef = useRef<WebView>(null);
  const lastReportedRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastReportedRef.current === null || lastReportedRef.current === value) return;
    webViewRef.current?.injectJavaScript(
      `window.__mdSetValue && window.__mdSetValue(${JSON.stringify(value)}); true;`,
    );
  }, [value]);

  const onMessage = (event: WebViewMessageEvent) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (typeof parsed !== "object" || parsed === null || !("type" in parsed)) return;
    const message = parsed as { type?: unknown; value?: unknown; selection?: unknown };
    if (message.type !== "change" || typeof message.value !== "string") return;
    const selection = message.selection as { start?: unknown; end?: unknown } | undefined;
    const range = {
      start: typeof selection?.start === "number" ? selection.start : 0,
      end: typeof selection?.end === "number" ? selection.end : 0,
    };
    lastReportedRef.current = message.value;
    onChange(message.value, range);
    onSelectionChange?.(range);
  };

  return (
    <View
      style={{ flex: 1 }}
      accessibilityLabel={accessibilityLabel ?? "WebView CodeMirror editor"}
    >
      <WebView
        ref={webViewRef}
        source={{ html: WEBVIEW_EDITOR_HTML }}
        injectedJavaScriptBeforeContentLoaded={`window.__mdInitial = ${JSON.stringify(value)}; true;`}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled={false}
        hideKeyboardAccessoryView
        keyboardDisplayRequiresUserAction={false}
        originWhitelist={["*"]}
        style={{ flex: 1 }}
      />
    </View>
  );
}
