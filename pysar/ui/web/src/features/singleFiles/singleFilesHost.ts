// Host calls and menu events for single sound files.

import { host, on } from "../../core/hostBridge";
import type { NewSoundKind } from "../creating/newSoundModel";

/**
 * A single file's audio for another archive's New sound sheet: its path and
 * the kind of sound it becomes. error says why the file can't be added.
 */
export type FileToAdd =
  | {
      path: string;
      kind: NewSoundKind;
      error?: undefined;
    }
  | { error: string };

export const singleFilesHost = {
  /** Return the audio of the single file in tab id for Add to archive. */
  fileToAdd: (id: string) => host<FileToAdd>("getFileToAdd", id),

  /** Return the extensions of the files Pysar opens, like ".brsar". */
  openable: () => host<string[]>("getOpenableExtensions"),

  /** Open files in tabs of their own, like a drop that no target accepts. */
  open: (paths: string[]) => host<void>("openDroppedFiles", paths),

  onAddToArchiveRequested: (listener: (request: { id: string | null }) => void) =>
    on<{ id: string | null }>("desktop.addToArchiveRequested", listener),
};
