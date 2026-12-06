// What the paste sheet shows once its paste job has ended. The sheet can get
// the job's end while it's still open, or for a retry from the Jobs tray.

import type { PastedSound, PastePlan } from "../../../shared/pasting";
import type { SheetChoices } from "./pasteChoices";
import type { SheetState } from "./pasteSheetModel";

/** What came of a paste job, as the host tells it (PasteJobResult). */
export interface PasteJobOutcome {
  sounds?: PastedSound[];
  description?: string;
  changed?: boolean;
}

/**
 * The sheet's state for a paste job that ended.
 *
 * A job that pasted gives the done phase with a result for each sound. A job
 * that the host refused as a whole gives the error phase with message. The
 * error offers Try Again when the refusal came because an archive changed.
 */
export function jobEndState(
  plan: PastePlan,
  choices: SheetChoices,
  outcome: PasteJobOutcome,
  message: string,
): SheetState {
  if (outcome.sounds) {
    return { phase: "done", plan, choices, sounds: outcome.sounds, description: outcome.description ?? "" };
  }

  return { phase: "error", plan, choices, message, retry: outcome.changed === true };
}
