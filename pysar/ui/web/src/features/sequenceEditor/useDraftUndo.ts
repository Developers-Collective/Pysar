import { redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { onEditorUndo, setEditorUndo } from "./sequenceHost";

/**
 * Route the Edit menu's Undo and Redo to CodeMirror while the sequence editor
 * is open.
 *
 * Score edits dispatch CodeMirror transactions too, so the editor's history
 * covers all draft changes. Closing the editor restores archive-level undo.
 */
export function useDraftUndo(editor: () => EditorView | null): void {
  const latest = useRef(editor);
  latest.current = editor;

  const sent = useRef<string | null>(null);

  const report = (): void => {
    const view = latest.current();
    const state = view ? { undo: undoDepth(view.state) > 0, redo: redoDepth(view.state) > 0 } : null;
    const key = JSON.stringify(state);
    if (key === sent.current) {
      return;
    }

    sent.current = key;
    void setEditorUndo(state).catch(() => {});
  };

  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    const off = onEditorUndo(request => {
      const view = latest.current();
      if (!view) {
        return;
      }

      if (request.redo) {
        redo(view);
      } else {
        undo(view);
      }

      reportRef.current();
    });

    return () => {
      off();
      void setEditorUndo(null).catch(() => {});
      sent.current = null;
    };
  }, []);

  useEffect(() => report());
}
