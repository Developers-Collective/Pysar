// Coordinate patch actions shared by the File menu and Version control.
// Applying opens a preview sheet and replays the held sound when the patch
// changes how it plays. Exporting reports the saved file and any changes
// omitted from the patch.

import type { PatchOutcome, PatchPreview } from "../../../shared/sidebar";
import { showError, showNotice } from "../../core/pageErrors";
import { fileName } from "../../core/wording/words";
import { cancelPatch, choosePatchFile, exportPatchFile } from "./patchHost";
import { EXPORT_FAILED, exportedTitle, exportNote, OPEN_FAILED } from "./patchWording";

/** A patch the user chose for an archive, with the host's check of it. */
export interface PatchRequest {
  archiveId: string;
  preview: PatchPreview;
}

let current: PatchRequest | null = null;
let choosing = false;
const listeners = new Set<() => void>();

export function subscribePatchRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function currentPatchRequest(): PatchRequest | null {
  return current;
}

function show(request: PatchRequest | null): void {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Ask the user for a patch file, then open the patch sheet for it. Nothing
 * happens while a patch sheet or the file dialog is already open.
 */
export function choosePatch(archiveId: string): void {
  if (current || choosing) {
    return;
  }

  choosing = true;
  choosePatchFile(archiveId)
    .then(
      preview => {
        if (preview) {
          show({ archiveId, preview });
        }
      },
      (error: unknown) => showError(OPEN_FAILED, error),
    )
    .finally(() => {
      choosing = false;
    });
}

/**
 * Close the patch sheet. When applied is false, the host also forgets the
 * patch it checked.
 */
export function closePatch(applied: boolean): void {
  if (current && !applied) {
    void cancelPatch(current.archiveId).catch(() => {});
  }

  show(null);
}

/**
 * Save the archive's changes from its original as a patch file that the user
 * picks. A notice names the file and lists the changes that were left out.
 */
export function exportPatch(archiveId: string): void {
  exportPatchFile(archiveId).then(
    exported => {
      if (exported) {
        showNotice(exportedTitle(fileName(exported.path)), exportNote(exported.leftOut));
      }
    },
    (error: unknown) => showError(EXPORT_FAILED, error),
  );
}

/**
 * Return whether applied operations change how the sound of this name plays:
 * its settings, file data or the player limits.
 *
 * File data can belong to a bank or wave archive that the sound plays from,
 * so any change to file data counts.
 */
export function changesPlayback(outcomes: readonly PatchOutcome[], soundName: string | null): boolean {
  for (const outcome of outcomes) {
    if (outcome.skip) {
      continue;
    }

    if (outcome.action === "data" || outcome.kind === "limits") {
      return true;
    }

    const setsSound = outcome.action === "set" && outcome.kind === "sounds";
    if (setsSound && outcome.name !== null && outcome.name === soundName) {
      return true;
    }
  }

  return false;
}
