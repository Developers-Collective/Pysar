// Opens the export sheet (ExportSheet.tsx) for sounds of an archive: from File > Export sounds…, the sound list's
// context menu, or a drag out of the window, which passes the drop folder.

export interface SoundExportRequest {
  archiveId: string;
  soundIds: number[];
  /** The destination, like a drop folder. Without it the sheet starts at the last folder. */
  folder?: string;
  /** Whether files were written. False when the sheet closes without exporting, or the export is cancelled or fails. */
  onDone?: (ok: boolean) => void;
}

/** A request the sheet shows. nonce tells repeated requests for the same sounds apart. */
export interface ShownSoundExport extends SoundExportRequest {
  nonce: number;
}

let current: ShownSoundExport | null = null;
let running = false;
let nonce = 0;
const listeners = new Set<() => void>();

export function subscribeSoundExport(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentSoundExport(): ShownSoundExport | null {
  return current;
}

function show(request: ShownSoundExport | null) {
  current = request;
  for (const listener of listeners) listener();
}

/** Opens the export sheet. It replaces an open sheet that isn't exporting yet. While one exports, the request is
    turned down with onDone(false). */
export function openSoundExport(request: SoundExportRequest): void {
  if (!request.soundIds.length || running) {
    request.onDone?.(false);
    return;
  }
  current?.onDone?.(false);
  show({ ...request, soundIds: [...request.soundIds], nonce: ++nonce });
}

/** The sheet started or finished writing files. Newer requests wait meanwhile. */
export function setSoundExportRunning(value: boolean): void {
  running = value;
}

/** Closes the sheet and reports to the opener once */
export function closeSoundExport(shown: ShownSoundExport, ok: boolean): void {
  if (current !== shown) return;
  running = false;
  show(null);
  shown.onDone?.(ok);
}
