// Convert host results and thrown errors to the same inline presentation.
// Technical details stay separate from the message the user reads first.

import { errorDetails, errorMessage } from "../../core/common";

/** An error message and optional technical text for its Details disclosure. */
export interface InlineError {
  message: string;
  details?: string;
}

/** Return the message and technical details of a thrown or host error. */
export function inlineError(reason: unknown): InlineError {
  if (reason && typeof reason === "object" && "error" in reason && typeof reason.error === "string") {
    const details = "details" in reason && typeof reason.details === "string" ? reason.details : undefined;

    return { message: reason.error, details };
  }

  return { message: errorMessage(reason), details: errorDetails(reason) };
}
