// The Undo of an edit's toast. It moves the archive's history back to before
// the edit, and says so when the archive changed since.

import type { UndoPoint } from "../../../shared/listEdits";
import { jumpToHistory } from "../../core/workspace/archiveHost";
import { errorToast, showToast } from "./Toasts";

export type { UndoPoint };

/** Explain an Undo failure, directing stale revisions to Version control. */
export const undoFailed = (error: string): string =>
  /changed/i.test(error) ? "The archive changed after this edit. Undo it in Version control." : error;

/**
 * Return what a toast's Undo runs for an edit of an archive, or undefined
 * when the edit has no undo point. If the archive changed since the edit,
 * Undo fails and a toast says why.
 */
export function undoOf(archiveId: string, undo: UndoPoint): (() => void) | undefined {
  if (!undo) {
    return undefined;
  }

  return () => {
    void jumpToHistory(archiveId, undo.position, undo.revision).then(
      answer => {
        if (answer.error) {
          showToast({ text: undoFailed(answer.error), error: true });
        }
      },
      reason => showToast(errorToast(reason)),
    );
  };
}
