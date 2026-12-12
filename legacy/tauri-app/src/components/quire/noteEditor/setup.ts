import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightSpecialChars,
  keymap,
  rectangularSelection,
  WidgetType,
} from "@codemirror/view";
import { type Extension, Compartment, EditorState } from "@codemirror/state";
import { HighlightStyle, indentOnInput } from "@codemirror/language";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { saveImage } from "@/lib/images";
import { INLINE_TITLE_CLASS } from "../proseClasses";

export const externalHref = /^(https?:|data:|blob:|asset:)/i;

/* Paste/drop an image file: store it under `assets/` via the backend and
   embed the returned vault-relative path as markdown at the caret. */
export async function insertImages(view: EditorView, dir: string, files: File[]) {
  for (const file of files) {
    try {
      const rel = await saveImage(dir, file);
      const md = `![](${rel})`;
      const pos = view.state.selection.main.head;
      view.dispatch({
        changes: { from: pos, insert: md },
        selection: { anchor: pos + md.length },
        userEvent: "input.paste",
      });
    } catch (e) {
      console.error("image paste failed", e);
    }
  }
  view.focus();
}

/* Same pieces as basicSetup, minus fold gutter, autocompletion, bracket
   closing, line numbers and the default highlight style (we bring our own). */
export const editorSetup: Extension = [
  highlightSpecialChars(),
  history(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  rectangularSelection(),
  crosshairCursor(),
  keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap]),
];

/* ── markdown + generic code tokens, wired to the app syntax palette ─── */

export const mdHighlight = HighlightStyle.define([
  { tag: t.heading, fontWeight: "600", color: "var(--foreground)" },
  { tag: t.heading1, fontSize: "1.25em" },
  { tag: t.heading2, fontSize: "1.12em" },
  { tag: t.strong, fontWeight: "700", color: "var(--foreground)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through", color: "var(--muted-foreground)" },
  { tag: t.link, color: "var(--primary)" },
  { tag: t.url, color: "var(--muted-foreground)" },
  { tag: t.quote, color: "color-mix(in oklab, var(--foreground) 75%, transparent)" },
  { tag: t.contentSeparator, color: "var(--muted-foreground)" },
  { tag: t.processingInstruction, color: "var(--muted-foreground)" },
  { tag: t.escape, color: "var(--primary)" },
  { tag: t.character, color: "var(--primary)" },
  { tag: t.keyword, color: "var(--hl-kw)" },
  { tag: t.string, color: "var(--hl-str)" },
  { tag: t.number, color: "var(--hl-num)" },
  { tag: t.bool, color: "var(--hl-num)" },
  { tag: t.atom, color: "var(--hl-num)" },
  { tag: t.null, color: "var(--hl-num)" },
  { tag: t.self, color: "var(--hl-kw)" },
  { tag: t.comment, color: "var(--hl-com)", fontStyle: "italic" },
  { tag: t.meta, color: "var(--hl-com)" },
  { tag: t.function(t.variableName), color: "var(--hl-fn)" },
  { tag: t.propertyName, color: "var(--hl-fn)" },
  { tag: t.typeName, color: "var(--hl-type)" },
  { tag: t.className, color: "var(--hl-type)" },
  { tag: t.tagName, color: "var(--hl-type)" },
  { tag: t.attributeName, color: "var(--hl-fn)" },
  { tag: t.labelName, color: "var(--hl-fn)" },
]);

/* Inline title above the content, scrolling with the document. */
export class InlineTitleWidget extends WidgetType {
  constructor(readonly title: string) {
    super();
  }

  eq(other: InlineTitleWidget) {
    return other.title === this.title;
  }

  toDOM(view: EditorView) {
    const el = document.createElement("h1");
    el.className = INLINE_TITLE_CLASS;
    el.textContent = this.title;
    // Clicking the title enters the document at its very top — same as
    // Obsidian's inline title. Without this, ignoreEvent() below would make
    // CodeMirror swallow the click entirely (no focus, no caret).
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({ selection: { anchor: 0 }, userEvent: "select.pointer" });
      view.focus();
    });
    return el;
  }

  ignoreEvent() {
    return true;
  }
}

/* Transparent editor surface so it blends with the app background; all
   colors come from CSS variables, so the light/dark switch is automatic. */
export function makeTheme(dark: boolean) {
  return EditorView.theme(
    {
      "&": { height: "100%", backgroundColor: "transparent", color: "var(--foreground)" },
      ".cm-scroller": {
        fontFamily: "var(--editor-font-family)",
        fontSize: "var(--editor-font-size)",
        lineHeight: "1.65",
        fontKerning: "normal",
        textRendering: "optimizeLegibility",
      },
      /* Reading measure: the 48rem column from the old wrapper, now applied to
         the content itself (with its side gutters) so the scroller spans the
         full pane and its scrollbar docks at the right edge. clamp() stands in
         for the px-6/sm:px-10 media queries a theme object can't express. */
      ".cm-content": {
        maxWidth: "48rem",
        margin: "0 auto",
        caretColor: "var(--primary)",
        padding: "4px clamp(1.5rem, 4vw, 2.5rem) 40vh",
      },
      "&.cm-focused": { outline: "none" },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--primary)" },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
        backgroundColor: "color-mix(in oklab, var(--primary) 30%, transparent)",
      },
      ".cm-panels": { backgroundColor: "var(--panel)", color: "var(--foreground)" },
      ".cm-panels.cm-search": { borderBottom: "1px solid var(--border)" },
      ".cm-panel.cm-search label": { fontSize: "12px" },
      ".cm-searchMatch": {
        backgroundColor: "color-mix(in oklab, var(--primary) 25%, transparent)",
      },
      ".cm-searchMatch-selected": {
        backgroundColor: "color-mix(in oklab, var(--primary) 45%, transparent)",
      },

      /* ── inline markdown preview (livePreview.ts decorations) ────────── */
      ".cm-md-strong": { fontWeight: "700", color: "var(--foreground)" },
      ".cm-md-em": { fontStyle: "italic" },
      ".cm-md-strike": { textDecoration: "line-through", color: "var(--muted-foreground)" },
      ".cm-md-inlinecode": {
        backgroundColor: "color-mix(in oklab, var(--muted) 70%, transparent)",
        border: "1px solid color-mix(in oklab, var(--border) 70%, transparent)",
        borderRadius: "4px",
        padding: "1px 5px",
        fontFamily: "var(--code-font-family)",
        fontSize: "var(--code-font-size)",
        fontVariantLigatures: "contextual",
        lineHeight: "1.35",
        color: "var(--primary)",
      },
      ".cm-md-link": {
        color: "var(--primary)",
        textDecoration: "underline",
        textUnderlineOffset: "2px",
        textDecorationColor: "color-mix(in oklab, var(--primary) 40%, transparent)",
      },
      /* Same look as read-mode links (NotePreview.tsx LINK_CLASS). */
      ".cm-md-wikilink": {
        color: "var(--primary)",
        textDecoration: "underline",
        textUnderlineOffset: "2px",
        textDecorationColor: "color-mix(in oklab, var(--primary) 40%, transparent)",
        cursor: "pointer",
      },
      ".cm-md-image": { color: "var(--muted-foreground)", fontStyle: "italic" },
      ".cm-md-image-widget": {
        display: "inline-block",
        fontStyle: "normal",
        cursor: "zoom-in",
        maxWidth: "100%",
        verticalAlign: "middle",
      },
      ".cm-md-image-widget img": {
        display: "block",
        maxWidth: "100%",
        borderRadius: "6px",
        border: "1px solid var(--border)",
      },
      ".cm-md-image-missing": { color: "var(--destructive, #b91c1c)" },
      ".cm-md-syntax": { color: "var(--muted-foreground)" },
      ".cm-md-heading": { fontWeight: "700", color: "var(--heading)" },
      ".cm-md-h1": { fontSize: "1.6em" },
      ".cm-md-h2": { fontSize: "1.4em" },
      ".cm-md-h3": { fontSize: "1.2em" },
      ".cm-md-h4, .cm-md-h5, .cm-md-h6": { fontSize: "1.05em" },
      ".cm-md-quote": {
        borderLeft: "2px solid var(--border)",
        paddingLeft: "12px",
        color: "color-mix(in oklab, var(--foreground) 75%, transparent)",
      },
      ".cm-md-codeblock": {
        backgroundColor: "color-mix(in oklab, var(--panel) 88%, transparent)",
        borderLeft: "2px solid color-mix(in oklab, var(--primary) 35%, transparent)",
        paddingLeft: "14px",
        paddingRight: "14px",
        fontFamily: "var(--code-font-family)",
        fontSize: "var(--code-font-size)",
        fontVariantLigatures: "contextual",
        lineHeight: "1.65",
      },
      /* YAML frontmatter: one muted block; no HR widgets inside it. */
      ".cm-md-frontmatter": {
        color: "var(--muted-foreground)",
        fontFamily: "var(--code-font-family)",
        fontSize: "0.85em",
      },
      /* Obsidian's ==highlight==. */
      ".cm-md-highlight": {
        backgroundColor: "color-mix(in oklab, var(--primary) 20%, transparent)",
        borderRadius: "3px",
        padding: "1px 2px",
      },
      ".cm-md-hr": { border: "none", borderTop: "1px solid var(--border)", margin: "8px 0" },
      ".cm-md-task": {
        display: "inline-block",
        width: "15px",
        height: "15px",
        margin: "0 6px 0 0",
        border: "1px solid var(--muted-foreground)",
        borderRadius: "4px",
        verticalAlign: "-2px",
        cursor: "pointer",
        position: "relative",
      },
      '.cm-md-task[data-checked="true"]': {
        backgroundColor: "var(--primary)",
        borderColor: "var(--primary)",
      },
      '.cm-md-task[data-checked="true"]::after': {
        content: '""',
        position: "absolute",
        left: "4px",
        top: "1px",
        width: "4px",
        height: "8px",
        borderRight: "2px solid var(--primary-foreground)",
        borderBottom: "2px solid var(--primary-foreground)",
        transform: "rotate(45deg)",
      },

      /* ── tables ────────────────────────────────────────────────────────
         Inactive tables read as a table: the header carries the row tint,
         pipes recede, and the delimiter line is replaced with a hairline
         (TableRuleWidget). Entering the table shows the raw markdown again,
         so the text under the caret is always exactly what gets saved. */
      ".cm-md-table-header": {
        backgroundColor: "color-mix(in oklab, var(--muted) 55%, transparent)",
        fontWeight: "600",
        color: "var(--foreground)",
      },
      ".cm-md-table-row": {
        backgroundColor: "color-mix(in oklab, var(--muted) 18%, transparent)",
      },
      ".cm-md-table-pipe": {
        color: "var(--muted-foreground)",
        opacity: "0.55",
      },
      ".cm-md-table-rule-widget": {
        display: "inline-block",
        width: "100%",
        height: "1px",
        verticalAlign: "middle",
        backgroundColor: "var(--border)",
      },
    },
    { dark },
  );
}

export const themeCompartment = new Compartment();
