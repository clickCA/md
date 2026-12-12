import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Decoration, EditorView, keymap } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { indentUnit, syntaxHighlighting } from "@codemirror/language";
import { indentWithTab } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import { openUrl } from "@tauri-apps/plugin-opener";
import { invoke } from "@tauri-apps/api/core";
import { Sparkles } from "lucide-react";
import { fileName, type VaultFile } from "@/lib/vault";
import { TYPOGRAPHY_EVENT } from "@/lib/typography";
import { useBackClose } from "@/hooks/useBackClose";
import { errorMessage } from "@/lib/ipc";
import { pickAiProvider, runAiText, stopAi } from "@/lib/ai";
import { readAgentProvider, type AgentProviderInfo } from "@/lib/agent";
import {
  AI_ACTIONS,
  isStale,
  makeRequest,
  normalizeSuggestion,
  planApply,
  type AiAction,
} from "@/lib/ai-selection";
import { AiSuggestionCard, type AiPhase, type AiPhaseActive } from "./AiSuggestion";
import { extractImages, type ImageRef, imageFiles } from "@/lib/images";
import { ImageViewer } from "./ImageViewer";
import { mdLivePreview } from "./livePreview";
import { tableKeymap } from "./tableEditing";
import {
  editorSetup,
  externalHref,
  insertImages,
  InlineTitleWidget,
  makeTheme,
  mdHighlight,
  themeCompartment,
} from "./noteEditor/setup";

export type EditorHandle = { jumpTo: (line: number) => void };

type Props = {
  file: VaultFile;
  /** Vault root — where pasted images get stored (`assets/…`). */
  dir: string;
  onChange: (content: string) => void;
  onCursor: (line: number, col: number) => void;
  dark: boolean;
  /** Ctrl/Cmd+click on a [[wikilink]] opens that note (same as read mode). */
  onOpenLink?: (title: string) => void;
};

export const MarkdownEditor = forwardRef<EditorHandle, Props>(function MarkdownEditor(
  { file, dir, onChange, onCursor, onOpenLink, dark },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const callbacks = useRef({ dir, onChange, onCursor, onOpenLink });
  useEffect(() => {
    callbacks.current = { dir, onChange, onCursor, onOpenLink };
  });

  // Full-screen image viewer, opened by clicking a rendered image. The
  // gallery mirrors the note's image order, read from the live buffer.
  const [viewer, setViewer] = useState<{ images: ImageRef[]; index: number } | null>(null);
  useBackClose(viewer !== null, () => setViewer(null));
  const openImage = (src: string) => {
    const content = viewRef.current?.state.doc.toString() ?? file.content;
    const gallery = extractImages(content);
    const index = gallery.findIndex((im) => im.src === src);
    setViewer({
      images: gallery.length > 0 ? gallery : [{ src, alt: "" }],
      index: Math.max(0, index),
    });
  };

  // ── inline AI (selection rewrite) ────────────────────────────────────
  // The floating layer is state here, but every transition is guarded by
  // the captured (doc, range) pair from lib/ai-selection: Accept applies
  // only against an unchanged document, so concurrent edits can never be
  // clobbered and a late result can never write to the wrong file.
  const [ai, setAi] = useState<AiPhase>({ kind: "idle" });
  const aiSessionRef = useRef(0);
  const [selAnchor, setSelAnchor] = useState<{ x: number; y: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const lastActionRef = useRef<AiAction | null>(null);
  // Mirror for the CodeMirror update listener, which is created once and
  // would otherwise close over the first render's phase.
  const aiRef = useRef<AiPhase>(ai);
  aiRef.current = ai;

  /** Viewport-relative anchor (inside the host) for a document position. */
  const anchorFor = (pos: number): { x: number; y: number } | null => {
    const view = viewRef.current;
    const host = hostRef.current;
    if (!view || !host) return null;
    const coords = view.coordsAtPos(pos);
    if (!coords) return null;
    const rect = host.getBoundingClientRect();
    return {
      x: Math.min(Math.max(8, coords.left - rect.left), Math.max(8, rect.width - 340)),
      y: Math.min(Math.max(8, coords.bottom - rect.top + 8), Math.max(8, rect.height - 80)),
    };
  };

  const runAction = async (action: AiAction) => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    // kind: "insert" presets (continue) run at the selection's end; the
    // context is the text tail before it, so the model knows what to go on
    // with. Select presets require a non-empty selection.
    const req = makeRequest(view.state.doc.toString(), from, to, action);
    if (!req) return;
    lastActionRef.current = action;
    const anchor = anchorFor(from) ?? { x: 16, y: 16 };
    // Session guard: results of a discarded request (note switch, newer
    // request) resolve into nothing at all.
    const session = ++aiSessionRef.current;
    setAi({ kind: "generating", req, streamed: "", anchor });
    try {
      const providers = await invoke<AgentProviderInfo[]>("agent_detect");
      const provider = pickAiProvider(providers, readAgentProvider("opencode"));
      if (session !== aiSessionRef.current) return;
      if (!provider) {
        setAi({
          kind: "unavailable",
          hint: providers[0]?.installHint ?? "install opencode, codex, or Claude Code",
          anchor,
        });
        return;
      }
      const result = await runAiText({
        dir,
        provider: provider.id,
        instruction: req.instruction,
        context: req.context ?? req.original,
        onChunk: (t) => {
          if (session !== aiSessionRef.current) return;
          setAi((prev) =>
            prev.kind === "generating" ? { ...prev, streamed: prev.streamed + t } : prev,
          );
        },
      });
      if (session !== aiSessionRef.current) return;
      if (result.status === "cancelled") {
        setAi({ kind: "idle" });
        return;
      }
      // Insertions (empty range) keep the reply's leading whitespace —
      // "…end. ␣Continued…" needs that space.
      const suggestion = normalizeSuggestion(req.original, result.text, {
        keepLeading: req.from === req.to,
      });
      if (!suggestion) {
        setAi({
          kind: "unavailable",
          hint:
            result.status === "timeout"
              ? "the AI timed out — try again"
              : "the AI returned an empty reply",
          anchor,
        });
        return;
      }
      setAi({
        kind: "review",
        req,
        suggestion,
        // Staleness is evaluated live (see the update listener below); this
        // covers edits that happened before the reply arrived.
        stale: isStale(req, view.state.doc.toString()),
        anchor,
      });
    } catch (e) {
      if (session === aiSessionRef.current) {
        setAi({ kind: "unavailable", hint: errorMessage(e), anchor });
      }
    }
  };

  const acceptAi = () => {
    const view = viewRef.current;
    if (!view || ai.kind !== "review") return;
    const plan = planApply(ai.req, view.state.doc.toString(), ai.suggestion);
    if (!plan.ok) {
      setAi({ ...ai, stale: true });
      return;
    }
    view.dispatch({ changes: { from: plan.from, to: plan.to, insert: plan.insert } });
    setAi({ kind: "idle" });
    view.focus();
  };

  const rejectAi = () => {
    aiSessionRef.current += 1;
    setAi({ kind: "idle" });
    viewRef.current?.focus();
  };

  const regenerateAi = () => {
    aiSessionRef.current += 1;
    setAi({ kind: "idle" });
    const action = lastActionRef.current;
    if (action) void runAction(action);
  };

  const cancelAi = () => {
    void stopAi();
  };

  useImperativeHandle(ref, () => ({
    jumpTo: (line) => {
      const view = viewRef.current;
      if (!view) return;
      const target = Math.min(Math.max(line, 0), view.state.doc.lines - 1);
      const info = view.state.doc.line(target + 1);
      view.dispatch({ selection: { anchor: info.from }, scrollIntoView: true });
      view.focus();
    },
  }));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: file.content,
        extensions: [
          // Table keys first: Tab must move cells rather than indent, and
          // Enter must grow the table rather than continue the markdown line.
          // They only act when the caret is inside a table, so the normal
          // markdown bindings below still own everything else.
          keymap.of([...tableKeymap, ...markdownKeymap, indentWithTab]),
          editorSetup,
          // codeLanguages: fenced blocks (```rust …) get real parsing for the
          // language named after the fence. Each grammar lazy-loads on first
          // use, so startup cost stays flat no matter how many are bundled.
          markdown({ base: markdownLanguage, codeLanguages: languages }),
          mdLivePreview({ dir, onOpenImage: openImage }),
          // Ctrl/Cmd+click follows links: [[wikilinks]] and relative
          // markdown links open that note, external URLs open in the system
          // browser. Plain clicks are untouched — they place the caret and
          // reveal the line's raw syntax.
          EditorView.domEventHandlers({
            mousedown: (event) => {
              if (!(event.metaKey || event.ctrlKey)) return false;
              const target = event.target as Element | null;
              const wiki = target?.closest("[data-wikilink]");
              if (wiki) {
                const open = callbacks.current.onOpenLink;
                if (open) {
                  event.preventDefault();
                  open(wiki.getAttribute("data-wikilink") ?? "");
                  return true;
                }
              }
              const anchor = target?.closest("[data-href]");
              const href = anchor?.getAttribute("data-href") ?? "";
              if (anchor && href && !href.startsWith("#") && !externalHref.test(href)) {
                // Relative link to another note — the workspace resolves it
                // against the current note's folder.
                const open = callbacks.current.onOpenLink;
                if (open) {
                  event.preventDefault();
                  open(href);
                  return true;
                }
              }
              if (anchor && externalHref.test(href)) {
                event.preventDefault();
                void openUrl(href).catch(() => undefined);
                return true;
              }
              return false;
            },
            /* Image paste/drop: clipboard screenshots and dragged image files
               are stored in the vault and embedded as markdown. Text paste
               (no files) falls through to CodeMirror's default handling. */
            paste: (event, view) => {
              const files = imageFiles(event.clipboardData);
              if (!files.length) return false;
              event.preventDefault();
              void insertImages(view, callbacks.current.dir, files);
              return true;
            },
            dragover: (event) => {
              if (!imageFiles(event.dataTransfer).length) return false;
              // Without this the webview navigates to the dropped file.
              event.preventDefault();
              return true;
            },
            drop: (event, view) => {
              const files = imageFiles(event.dataTransfer);
              if (!files.length) return false;
              event.preventDefault();
              void insertImages(view, callbacks.current.dir, files);
              return true;
            },
          }),
          indentUnit.of("  "),
          EditorView.lineWrapping,
          themeCompartment.of(makeTheme(dark)),
          syntaxHighlighting(mdHighlight),
          EditorView.decorations.of(
            Decoration.set([
              Decoration.widget({
                widget: new InlineTitleWidget(fileName(file.path)),
                side: -1,
                block: true,
              }).range(0),
            ]),
          ),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              callbacks.current.onChange(update.state.doc.toString());
              // A review card that was fresh goes stale the moment the
              // document moves — evaluated live, not only at Accept time.
              const cur = aiRef.current;
              if (
                cur.kind === "review" &&
                !cur.stale &&
                isStale(cur.req, update.state.doc.toString())
              ) {
                setAi({ ...cur, stale: true });
              }
            }
            if (update.selectionSet) {
              const head = update.state.selection.main.head;
              const pos = update.state.doc.lineAt(head);
              callbacks.current.onCursor(pos.number, head - pos.from + 1);
              // Selection affordance for inline AI: shown while a non-empty
              // range is selected and no AI card is open.
              const { from, to } = update.state.selection.main;
              setSelAnchor(from < to ? anchorFor(from) : null);
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- editor is remounted per file (key)
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeCompartment.reconfigure(makeTheme(dark)) });
  }, [dark]);

  // Typography settings change only CSS custom properties; CodeMirror needs a
  // fresh measure so line heights, scroll bounds and click hitboxes follow
  // the new font/size.
  useEffect(() => {
    const remeasure = () => viewRef.current?.requestMeasure();
    document.addEventListener(TYPOGRAPHY_EVENT, remeasure);
    return () => document.removeEventListener(TYPOGRAPHY_EVENT, remeasure);
  }, []);

  // Adopt external edits (e.g. a sync pull changed this note on disk).
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (file.content !== view.state.doc.toString()) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: file.content } });
    }
  }, [file.content]);

  return (
    <div className="relative h-full min-h-0">
      {/* Full-width host: CodeMirror owns the scroller (virtual scrolling
          requires it), so centering must live INSIDE .cm-content — a centered
          wrapper here would dock the scrollbar to the text column instead of
          the editor pane's right edge. Mirrors NotePreview.tsx's structure. */}
      <div ref={hostRef} className="h-full" />
      {viewer && (
        <ImageViewer
          dir={dir}
          images={viewer.images}
          index={viewer.index}
          onNavigate={(index) => setViewer((v) => (v ? { ...v, index } : v))}
          onClose={() => setViewer(null)}
        />
      )}
      {/* Inline AI: affordance on selection, preset menu, card anchored to
          the request. */}
      {ai.kind === "idle" && selAnchor && !menuOpen && (
        <button
          type="button"
          className="absolute z-20 flex h-7 items-center gap-1 rounded-md border border-border bg-[var(--panel)] px-2 text-xs text-foreground shadow hover:bg-accent"
          style={{ left: selAnchor.x, top: selAnchor.y }}
          onClick={() => setMenuOpen(true)}
        >
          <Sparkles className="size-3.5 text-primary" aria-hidden /> AI
        </button>
      )}
      {ai.kind === "idle" && menuOpen && selAnchor && (
        <>
          {/* Dismiss catcher so clicking elsewhere closes the menu. */}
          <div className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} />
          <div
            className="absolute z-20 min-w-40 rounded-lg border border-border bg-[var(--panel)] p-1 shadow-lg"
            style={{ left: selAnchor.x, top: selAnchor.y }}
            role="menu"
            aria-label="AI actions"
          >
            {AI_ACTIONS.map((action) => (
              <button
                key={action.id}
                type="button"
                role="menuitem"
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
                onClick={() => {
                  setMenuOpen(false);
                  void runAction(action);
                }}
              >
                <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
                {action.label}
              </button>
            ))}
          </div>
        </>
      )}
      {ai.kind !== "idle" && "anchor" in ai && (
        <div className="absolute z-20" style={{ left: ai.anchor.x, top: ai.anchor.y }}>
          <AiSuggestionCard
            phase={ai as AiPhaseActive}
            onAccept={acceptAi}
            onReject={rejectAi}
            onRegenerate={regenerateAi}
            onCancel={cancelAi}
          />
        </div>
      )}
    </div>
  );
});
