// Open the export sheet for archive sounds from menus or a drag out of the
// window. A drop supplies the destination folder. Confirmation starts a
// background job and closes the sheet so several exports can run at once.

import type { SoundExportResult } from "../../../shared/exporting";

/** The selected sounds and optional destination of an export. */
export interface SoundExportRequest {
  archiveId: string;
  soundIds: number[];

  /**
   * The destination, like a drop folder. Without it the sheet starts at the
   * last folder.
   */
  folder?: string;

  /**
   * Called once with whether the export wrote files. ok is false when the
   * sheet closes without exporting or a newer request replaces the sheet.
   * ok is also false when the export job is cancelled or fails.
   */
  onDone?: (ok: boolean) => void;
}

/**
 * A request the sheet shows. nonce tells repeated requests for the same sounds
 * apart.
 */
export interface ShownSoundExport extends SoundExportRequest {
  nonce: number;
}

let current: ShownSoundExport | null = null;
let running = false;
let nonce = 0;
const listeners = new Set<() => void>();

export function subscribeSoundExport(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function currentSoundExport(): ShownSoundExport | null {
  return current;
}

function show(request: ShownSoundExport | null) {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Open the export sheet for a request. The request replaces a sheet that is
 * already open, and that sheet's onDone gets false.
 *
 * While a sheet is starting its job, a new request is turned down with
 * onDone(false). So is a request without sounds.
 */
export function openSoundExport(request: SoundExportRequest): void {
  if (!request.soundIds.length || running) {
    request.onDone?.(false);
    return;
  }
  current?.onDone?.(false);
  show({ ...request, soundIds: [...request.soundIds], nonce: ++nonce });
}

/**
 * Mark whether the sheet is starting its export job. While it is, new
 * requests are turned down with onDone(false).
 */
export function setSoundExportRunning(value: boolean): void {
  running = value;
}

/**
 * Close the sheet once its export runs as a job. When finished resolves, the
 * request's onDone gets its value. When finished rejects, onDone gets false.
 */
export function handOverSoundExport(shown: ShownSoundExport, finished: Promise<boolean>): void {
  if (current !== shown) {
    return;
  }

  running = false;
  show(null);
  finished.then(
    ok => shown.onDone?.(ok),
    () => shown.onDone?.(false),
  );
}

/**
 * What desktop.startSoundExport returns (sound_export.py
 * SoundExports.start()). null when the user cancelled the folder dialog.
 */
export type StartedSoundExport =
  | { status: "started"; jobId: string }
  | Extract<SoundExportResult, { status: "conflicts" | "error" }>
  | null;

/**
 * Close the sheet and call the request's onDone with ok. Nothing happens when
 * shown is no longer the open sheet, like on a second call.
 */
export function closeSoundExport(shown: ShownSoundExport, ok: boolean): void {
  if (current !== shown) {
    return;
  }

  running = false;
  show(null);
  shown.onDone?.(ok);
}
