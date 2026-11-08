import type { PatchPreview } from "../../shared/sidebar";
import { showError, showNotice } from "../shell/ArchiveErrors";
import { leftOutText } from "./patchWording";

// File > Apply patch… and Export patch…, and the History view's buttons. Applying opens the patch sheet
// (PatchSheet.tsx) with what of the patch applies. Exporting tells where the patch went and what it left out.

export interface PatchRequest {
  archiveId: string;
  preview: PatchPreview;
}

let current: PatchRequest | null = null;
let choosing = false;
const listeners = new Set<() => void>();

export function subscribePatchRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentPatchRequest(): PatchRequest | null {
  return current;
}

function show(request: PatchRequest | null) {
  current = request;
  for (const listener of listeners) listener();
}

/** Asks for a patch and opens the sheet. Does nothing while a sheet or the file dialog is open. */
export function choosePatch(archiveId: string) {
  if (current || choosing) return;
  choosing = true;
  window.desktop.choosePatch(archiveId).then(preview => {
    if (preview) show({ archiveId, preview });
  }, (error: unknown) => showError("Couldn't open the patch", error)).finally(() => { choosing = false; });
}

/** Closes the sheet. A patch that wasn't applied is let go in the host too. */
export function closePatch(applied: boolean) {
  if (current && !applied) void window.desktop.cancelPatch(current.archiveId).catch(() => {});
  show(null);
}

export function exportPatch(archiveId: string) {
  window.desktop.exportPatch(archiveId).then(exported => {
    if (!exported) return;
    const name = exported.path.split(/[\\/]/).pop() ?? exported.path;
    const left = exported.leftOut.length;
    showNotice(`Exported ${name}`, left ? `Left out:\n${leftOutText(exported.leftOut)}` : "");
  }, (error: unknown) => showError("Couldn't export the patch", error));
}
