// Sounds dropped on a folder outside Pysar (desktop.onExportDropped). The
// export sheet opens for that folder, and the host hears once whether files
// were written.

import type { ExportDrop } from "../../../shared/dragging";
import type { SoundExportRequest } from "./soundExport";

export type OpenSoundExport = (request: SoundExportRequest) => void;

/** Check whether a host event describes a file drop. */
export function isExportDrop(value: unknown): value is ExportDrop {
  const drop = value as Partial<ExportDrop> | null;
  return (
    !!drop &&
    typeof drop.archiveId === "string" &&
    typeof drop.folder === "string" &&
    typeof drop.token === "string" &&
    Array.isArray(drop.soundIds) &&
    drop.soundIds.every(id => Number.isInteger(id))
  );
}

/**
 * Open the export sheet for sounds dropped on a folder outside Pysar.
 *
 * finish is called exactly once with the drop's token. ok is true when the
 * export wrote files. It is false when no sheet can open or the sheet closes
 * without writing any.
 */
export function openDroppedExport(
  drop: ExportDrop,
  open: OpenSoundExport | null,
  finish: (token: string, ok: boolean) => Promise<void>,
) {
  let answered = false;
  const done = (ok: boolean) => {
    if (answered) {
      return;
    }

    answered = true;
    finish(drop.token, ok === true).catch(() => {});
  };
  if (!open) {
    done(false);
    return;
  }
  try {
    open({ archiveId: drop.archiveId, soundIds: drop.soundIds, folder: drop.folder, onDone: done });
  } catch (error) {
    console.error(error);
    done(false);
  }
}
