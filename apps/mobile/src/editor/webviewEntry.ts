/**
 * CodeMirror 6 entry that runs *inside* the spike WebView (#130,
 * option a). It is not imported by the app: `bundle-webview.mjs`
 * bundles this file (esbuild, iife + minify) into the generated
 * `webviewEditorHtml.ts` the WebView loads as an inline HTML string.
 *
 * Bridge contract (JSON strings both ways):
 * - in: `window.__mdInitial` (set before content loads), then
 *   `window.__mdSetValue(text)` / `window.__mdSetSelection(start, end)`
 * - out: `ReactNativeWebView.postMessage({type:"ready"})` once, then
 *   `{type:"change", value, selection}` on every document/selection
 *   change — the full document per keystroke, which is part of what
 *   the spike measures (a production editor would send deltas).
 */
import { basicSetup } from "codemirror";
import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { markdown } from "@codemirror/lang-markdown";

declare global {
  interface Window {
    __mdInitial?: string;
    __mdSetValue?: (text: string) => void;
    __mdSetSelection?: (start: number, end: number) => void;
    ReactNativeWebView?: { postMessage(message: string): void };
  }
}

const post = (payload: unknown) => {
  window.ReactNativeWebView?.postMessage(JSON.stringify(payload));
};

let suppressEcho = false;

const updateListener = EditorView.updateListener.of((update) => {
  if (!update.docChanged && !update.selectionSet) return;
  if (suppressEcho) return;
  const selection = update.state.selection.main;
  post({
    type: "change",
    value: update.state.doc.toString(),
    selection: {
      start: Math.min(selection.anchor, selection.head),
      end: Math.max(selection.anchor, selection.head),
    },
  });
});

const view = new EditorView({
  parent: document.getElementById("editor") ?? document.body,
  state: EditorState.create({
    doc: window.__mdInitial ?? "",
    extensions: [basicSetup, markdown(), updateListener],
  }),
});

window.__mdSetValue = (text: string) => {
  if (view.state.doc.toString() === text) return;
  suppressEcho = true;
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
  });
  suppressEcho = false;
};

window.__mdSetSelection = (start: number, end: number) => {
  const len = view.state.doc.length;
  view.dispatch({
    selection: {
      anchor: Math.max(0, Math.min(start, len)),
      head: Math.max(0, Math.min(end, len)),
    },
  });
};

post({ type: "ready" });
