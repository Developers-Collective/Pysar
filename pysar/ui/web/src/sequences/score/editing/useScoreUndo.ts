import { useEffect, useRef, type RefObject } from 'react';
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import { isMac } from '../../../common';

// Score edits (notes and event lanes) are MML edits in the code's history. While the score has
// focus, Undo and Redo act on the code instead of the archive. The page handles the keys itself
// and tells the host via setEditorUndo. The Edit menu then routes here too (onEditorUndo). With
// nothing to undo they do nothing, like in a text field.

const TEXT = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const isText = (target: EventTarget | null) => target instanceof Element && target.matches(TEXT);
// Ignore a menu undo this soon after our own key handling. The host may echo the same key.
const SAME_KEY_MS = 300;

export function useScoreUndo(root: RefObject<HTMLElement | null>, editor: (() => EditorView | null) | undefined) {
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const sent = useRef<string | null>(null);
  const focused = useRef(false);
  const keyed = useRef(0);

  const report = () => {
    const view = editorRef.current?.(), element = root.current, active = document.activeElement;
    const inside = Boolean(element && focused.current && active && element.contains(active) && !isText(active));
    const state = inside && view ? { undo: undoDepth(view.state) > 0, redo: redoDepth(view.state) > 0 } : null;
    const key = JSON.stringify(state);
    if (key === sent.current) return;
    sent.current = key;
    window.desktop?.setEditorUndo?.(state)?.catch(() => {});
  };
  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const focusin = () => { focused.current = true; reportRef.current(); };
    // activeElement is only updated after focusout.
    const focusout = () => window.setTimeout(() => { focused.current = element.contains(document.activeElement); reportRef.current(); });
    const keydown = (event: KeyboardEvent) => {
      if (isText(event.target) || event.altKey || !(isMac() ? event.metaKey : event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const again = key === 'z' && event.shiftKey || key === 'y' && !isMac() && !event.shiftKey;
      if (key !== 'z' && !again) return;
      const view = editorRef.current?.();
      if (!view) return;
      // Handle it here so the menu doesn't also act on the key.
      event.preventDefault(); event.stopPropagation();
      keyed.current = performance.now();
      if (again) redo(view); else undo(view);
      reportRef.current();
    };
    const off = window.desktop?.onEditorUndo?.(request => {
      const view = editorRef.current?.();
      if (!view || !focused.current || performance.now() - keyed.current < SAME_KEY_MS) return;
      if (request.redo) redo(view); else undo(view);
      reportRef.current();
    });
    element.addEventListener('focusin', focusin);
    element.addEventListener('focusout', focusout);
    element.addEventListener('keydown', keydown);
    return () => {
      element.removeEventListener('focusin', focusin);
      element.removeEventListener('focusout', focusout);
      element.removeEventListener('keydown', keydown);
      off?.();
      if (sent.current !== null && sent.current !== 'null') window.desktop?.setEditorUndo?.(null)?.catch(() => {});
      sent.current = null;
    };
  }, []);
  // Re-report after every render. Edits and undos change the depths.
  useEffect(() => { if (focused.current) report(); });
}
