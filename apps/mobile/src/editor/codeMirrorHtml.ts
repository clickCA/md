/**
 * Inline HTML for the isolated WebView CodeMirror prototype (#130,
 * variant (a)): a minimal CodeMirror 6 editor (same pinned versions
 * as `packages/ui`'s desktop editor) loaded from CDN ESM bundles,
 * posting `{type:'change'|'selection'|'ready'|'error', …}` messages
 * to React Native. The CDN load is itself a spike finding — an
 * offline-first vault app would have to inline this bundle (build
 * step + ~hundreds of KB in the APK) to drop the network dependency;
 * see the ADR's Editor feel section.
 *
 * The initial document is baked into the page (the WebView mounts
 * per-note, keyed by the host), so there is no load-then-set race.
 * Pure string building: unit-tested, no DOM/WebView imports.
 */

const CM_VIEW = "https://cdn.jsdelivr.net/npm/@codemirror/view@6.43.15/+esm";
const CM_STATE = "https://cdn.jsdelivr.net/npm/@codemirror/state@6.7.6/+esm";
const CM_COMMANDS = "https://cdn.jsdelivr.net/npm/@codemirror/commands@6.11.1/+esm";
const CM_MARKDOWN = "https://cdn.jsdelivr.net/npm/@codemirror/lang-markdown@6.5.2/+esm";

/** JSON string literal safe to inline in a <script> block. */
function jsStringLiteral(text: string): string {
  return JSON.stringify(text)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function buildCodeMirrorHtml(initialText: string, dark: boolean): string {
  const background = dark ? "#1c1917" : "#ffffff";
  const foreground = dark ? "#e7e5e4" : "#1c1917";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
<style>
  html, body { margin: 0; padding: 0; height: 100%; background: ${background}; }
  #editor { height: 100%; }
  .cm-editor { height: 100%; font-size: 16px; -webkit-tap-highlight-color: transparent; }
  .cm-scroller { font-family: ui-monospace, Menlo, Consolas, monospace; color: ${foreground}; }
  .cm-content { padding-bottom: 40vh; }
</style>
</head>
<body>
<div id="editor"></div>
<script type="module">
import { EditorView, keymap } from "${CM_VIEW}";
import { EditorState } from "${CM_STATE}";
import { history, defaultKeymap, historyKeymap } from "${CM_COMMANDS}";
import { markdown } from "${CM_MARKDOWN}";

var initialText = ${jsStringLiteral(initialText)};

function post(message) {
  if (window.ReactNativeWebView) {
    window.ReactNativeWebView.postMessage(JSON.stringify(message));
  }
}
window.addEventListener("error", function (event) {
  post({ type: "error", message: String(event.message || event.error || "unknown") });
});

var sendTimer = 0;
function scheduleSend(view) {
  // One postMessage per animation frame at most: the RN WebView
  // bridge serialises the whole document per message, and that
  // cost on a 10k-line note is part of what this spike measures.
  if (sendTimer) return;
  sendTimer = requestAnimationFrame(function () {
    sendTimer = 0;
    var sel = view.state.selection.main;
    post({
      type: "change",
      value: view.state.doc.toString(),
      start: sel.from,
      end: sel.to,
      t: performance.now(),
    });
  });
}

var view = new EditorView({
  state: EditorState.create({
    doc: initialText,
    extensions: [
      history(),
      markdown(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      EditorView.lineWrapping,
      EditorView.updateListener.of(function (update) {
        if (update.docChanged) {
          scheduleSend(update.view);
        } else if (update.selectionSet) {
          var sel = update.state.selection.main;
          post({ type: "selection", start: sel.from, end: sel.to, t: performance.now() });
        }
      }),
    ],
  }),
  parent: document.getElementById("editor"),
});
post({ type: "ready", t: performance.now() });
</script>
</body>
</html>`;
}
