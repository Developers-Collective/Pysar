// The toasts of the Banks view's edits, imports and exports. What the host
// changed to fit the bank, and what plays differently after an import, goes
// behind the toast's Details button.

import type { Toast } from "../../ui/notify/Toasts";
import { FITTED } from "./banksWords";

/**
 * A toast that says text, with the host's notes behind its Details button,
 * one on each line. Without notes the toast has no Details.
 */
export function notedToast(text: string, notes: readonly string[] | undefined): Toast {
  return notes?.length ? { text, details: notes.join("\n") } : { text };
}

/**
 * The toast of an edit whose values the host changed to fit the bank's
 * format. null when the host changed none. Such an edit needs no toast.
 */
export function fittedToast(result: { notes?: string[] }): Toast | null {
  return result.notes?.length ? notedToast(FITTED, result.notes) : null;
}
