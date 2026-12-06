// Store for the pending paste request. Requests come from Paste
// (usePasteCommands) and from drops (useSoundDrag and IncomingDrag).
// PasteSheetHost shows the latest one. A paste runs as a background job once
// confirmed. This window keeps the sheet's plan and choices for it, so a retry
// can open the sheet again where the job left off.

import type { PastePlan, SoundTransfer } from "../../../shared/pasting";
import type { SheetChoices } from "./pasteChoices";
import { jobEndState, type PasteJobOutcome } from "./pasteJobModel";
import type { SheetState } from "./pasteSheetModel";

/**
 * A request to open the paste sheet. nonce makes repeated requests for the
 * same sounds distinct.
 */
export interface PasteRequest {
  transfer: SoundTransfer;
  targetId: string;
  nonce: number;

  /**
   * Opens the sheet in this state instead of planning, like the results of a
   * job for a retry.
   */
  finished?: SheetState;
}

/** What the sheet chose for a paste job, kept for its retry. */
interface KeptPaste {
  transfer: SoundTransfer;
  targetId: string;
  plan: PastePlan;
  choices: SheetChoices;
}

// Jobs kept for retries. Each window keeps at most this many, like its list of
// jobs.
const KEPT_JOBS = 20;

let latest: PasteRequest | null = null;
let nonce = 0;
const listeners = new Set<() => void>();
const kept = new Map<string, KeptPaste>();

export function requestPaste(transfer: SoundTransfer, targetId: string, finished?: SheetState): void {
  latest = { transfer, targetId, nonce: ++nonce, ...(finished ? { finished } : {}) };
  for (const listener of listeners) {
    listener();
  }
}

/** Clears request if it's still the current one. */
export function dismissPaste(request: PasteRequest): void {
  if (latest?.nonce !== request.nonce) {
    return;
  }

  latest = null;
  for (const listener of listeners) {
    listener();
  }
}

/** For useSyncExternalStore. */
export function subscribePasteRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentPasteRequest(): PasteRequest | null {
  return latest;
}

/** Keeps the sheet's plan and choices for the job its paste became. */
export function keepPasteJob(jobId: string, request: PasteRequest, plan: PastePlan, choices: SheetChoices): void {
  kept.set(jobId, { transfer: request.transfer, targetId: request.targetId, plan, choices });
  for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT_JOBS))) {
    kept.delete(old);
  }
}

/** Whether this window can open the sheet again for a paste job. */
export function canRetryPasteJob(jobId: string): boolean {
  return kept.has(jobId);
}

/**
 * Opens the sheet on a paste job's results, where it offers to retry the sounds
 * that didn't go in.
 *
 * When the host refused the whole paste, the sheet opens on that error. If
 * the refusal came because an archive changed, the error offers Try Again.
 * Returns whether the window kept the job's choices.
 */
export function retryPasteJob(jobId: string, outcome: PasteJobOutcome, message: string): boolean {
  const found = kept.get(jobId);
  if (!found) {
    return false;
  }

  const finished = jobEndState(found.plan, found.choices, outcome, message);
  requestPaste(found.transfer, found.targetId, finished);
  return true;
}
