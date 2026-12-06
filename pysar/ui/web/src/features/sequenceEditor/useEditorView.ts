// After the user scrolls or types, Follow leaves the code alone this long.
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { foldKeymap } from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, StateEffect } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from "@codemirror/view";
import { useEffect, useState } from "react";
import { EDIT_OUTSIDE_SEQUENCE, EDIT_TOO_LONG } from "./editorWords";
import { mmlCompletion } from "./mmlCompletion";
import { mmlFold, mmlFoldGutter, mmlHighlight, mmlLanguageOf, mmlTheme } from "./mmlLanguage";
import { mmlSearch } from "./mmlSearch";
import { scoreSync } from "./score/codeSync";
import type { SequenceDraft } from "./sequenceDrafts";
import { sequenceFlowState } from "./sequenceFlow";
import { sequenceView } from "./sequenceView";

export const QUIET_MS = 3000;

/** CodeMirror document state and the callbacks owned by React. */
export interface EditorViewOptions {
  draft: SequenceDraft;

  /** The inspector asked to open at the sound's start label. */
  revealing: boolean;

  /** Read-only while an apply is running. */
  busy: boolean;
  host: React.RefObject<HTMLDivElement | null>;
  view: React.RefObject<EditorView | null>;
  mounted: React.RefObject<boolean>;
  following: React.RefObject<{ quietUntil: number }>;

  /** Refs so the keymap always calls the latest render's handlers. */
  play: React.RefObject<(line: number) => Promise<void>>;
  noteEdit: React.RefObject<(edit: "transpose" | "velocity", amount: number) => void>;
  goToLabel(editor: EditorView, pos: number): boolean;
  chooseFocus(symbol: string): void;
  jump(line: number): void;
  setError(message: string): void;
  setReferenceSymbol(symbol: string | null): void;
  setJumpHistory: React.Dispatch<React.SetStateAction<number[]>>;
  setPalette(open: boolean): void;
  setCursor(cursor: { line: number; column: number }): void;

  /** Called on every editor update, after draft.state is stored. */
  onUpdate(update: ViewUpdate): void;
}

/**
 * Mounts the draft's CodeMirror editor in host's shadow root.
 *
 * Extensions capture the options of the render that created them. Anything that
 * must stay current goes through refs, the draft object or state setters.
 */
export function useEditorView(options: EditorViewOptions) {
  const {
    draft,
    revealing,
    busy,
    host,
    view,
    mounted,
    following,
    play,
    noteEdit,
    goToLabel,
    chooseFocus,
    jump,
    setError,
    setReferenceSymbol,
    setJumpHistory,
    setPalette,
    setCursor,
    onUpdate,
  } = options;
  const [readOnly] = useState(() => new Compartment());
  useEffect(() => {
    mounted.current = true;
    const extensions = [
      sequenceView(
        draft.document.flow,
        draft.entireFile ?? false,
        {
          follow(from, to) {
            setJumpHistory(history => [...history.slice(-31), from]);
            const editor = view.current;
            if (editor) {
              editor.dispatch({
                selection: { anchor: to },
                effects: EditorView.scrollIntoView(to, { y: "center" }),
              });
              editor.focus();
            }
          },
          references(symbol) {
            setReferenceSymbol(symbol);
          },
          blocked() {
            if (mounted.current) {
              setError(EDIT_OUTSIDE_SEQUENCE);
            }
          },
        },
        draft.document.soundReferences,
      ),
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      history(),
      mmlFoldGutter,
      mmlFold,
      lintGutter(),
      mmlSearch,
      highlightSelectionMatches(),
      mmlLanguageOf(draft.document.vocabulary),
      mmlHighlight,
      mmlTheme,
      scoreSync(),
      mmlCompletion(draft.document.vocabulary, state => state.field(sequenceFlowState).labels.map(label => label.name)),
      keymap.of([
        { key: "F12", run: editor => goToLabel(editor, editor.state.selection.main.head) },
        {
          key: "Mod-p",
          run: () => {
            setPalette(true);
            return true;
          },
        },
        // Play from the cursor line's first time in the score, or from the
        // start.
        {
          key: "Mod-Enter",
          run: editor => {
            void play.current(editor.state.doc.lineAt(editor.state.selection.main.head).number);
            return true;
          },
        },
        // Transpose by a semitone, or by an octave with Shift.
        {
          key: "Mod-Alt-ArrowUp",
          run: () => {
            noteEdit.current("transpose", 1);
            return true;
          },
        },
        {
          key: "Mod-Alt-ArrowDown",
          run: () => {
            noteEdit.current("transpose", -1);
            return true;
          },
        },
        {
          key: "Mod-Alt-Shift-ArrowUp",
          run: () => {
            noteEdit.current("transpose", 12);
            return true;
          },
        },
        {
          key: "Mod-Alt-Shift-ArrowDown",
          run: () => {
            noteEdit.current("transpose", -12);
            return true;
          },
        },
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        ...foldKeymap,
        indentWithTab,
      ]),
      EditorView.contentAttributes.of({
        "aria-label": "MML source",
        spellcheck: "false",
        autocapitalize: "off",
        autocorrect: "off",
      }),
      EditorView.domEventHandlers({
        wheel() {
          following.current.quietUntil = performance.now() + QUIET_MS;
          return false;
        },
        keydown() {
          following.current.quietUntil = performance.now() + QUIET_MS;
          return false;
        },
        mousedown(event, editor) {
          following.current.quietUntil = performance.now() + QUIET_MS;
          if (!(event.metaKey || event.ctrlKey) || event.button !== 0) {
            return false;
          }

          const pos = editor.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos === null || !goToLabel(editor, pos)) {
            return false;
          }

          event.preventDefault();
          return true;
        },
        click(event, editor) {
          const flow = editor.state.field(sequenceFlowState);
          if (
            !flow.entire ||
            event.shiftKey ||
            !(event.target instanceof Element) ||
            event.target.closest(".cm-label-references")
          ) {
            return false;
          }

          const element = event.target.closest(".cm-line");
          if (!element) {
            return false;
          }

          const line = editor.state.doc.lineAt(editor.posAtDOM(element, 0));
          const label = flow.labels.find(label => label.pos === line.from);
          if (label) {
            chooseFocus(label.symbol);
          }
          return false;
        },
      }),
      // The host rejects MML over four million characters.
      EditorState.transactionFilter.of(tr => {
        if (tr.newDoc.length <= 4_000_000) {
          return tr;
        }

        queueMicrotask(() => {
          if (mounted.current) {
            setError(EDIT_TOO_LONG);
          }
        });
        return [];
      }),
      readOnly.of(EditorState.readOnly.of(false)),
      EditorView.updateListener.of(update => {
        draft.state = update.state;
        onUpdate(update);
      }),
    ];

    // A draft shown before (back in its tab or in another window) keeps its
    // cursor.
    const again = Boolean(draft.state ?? draft.selection);
    const state = draft.state
      ? draft.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state
      : EditorState.create({ doc: draft.text, extensions, selection: draft.selection });

    // In a shadow root CodeMirror uses constructable stylesheets. They pass
    // the packaged app's strict CSP and shell selectors can't reach the
    // editor.
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    const editor = new EditorView({ state, parent: root, root });
    view.current = editor;
    if (draft.scroll !== undefined && !revealing) {
      editor.scrollDOM.scrollTop = draft.scroll;

      // Shown again: sync the cursor to the status line and navigator. Take
      // focus back unless something else holds it (like the tab strip). A
      // reload-only remount leaves focus alone.
      if (again) {
        const head = state.selection.main.head;
        const line = state.doc.lineAt(head);
        setCursor({ line: line.number, column: head - line.from + 1 });
        if (!document.activeElement || document.activeElement === document.body) {
          editor.focus();
        }
      }
    } else {
      const lines = draft.text.split("\n");
      const line = lines.findIndex(text =>
        text
          .replace(/^\s*::/, "")
          .trim()
          .startsWith(`${draft.entryLabel}:`),
      );

      // For reserved tracks, land on the alloc_track right after the label.
      const alloc = revealing && line >= 0 && /^\s*alloc_track\b/.test(lines[line + 1] ?? "");
      if (line >= 0) {
        jump(line + 1 + (alloc ? 1 : 0));
      }
    }
    return () => {
      mounted.current = false;
      draft.state = editor.state;
      draft.scroll = editor.scrollDOM.scrollTop;
      const { anchor, head } = editor.state.selection.main;
      draft.selection = { anchor, head };
      editor.destroy();
      view.current = null;
    };
  }, [draft, readOnly, revealing]);
  useEffect(() => {
    view.current?.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(busy)) });
  }, [busy, readOnly]);
}
