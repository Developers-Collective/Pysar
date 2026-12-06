// Choose views and archive destinations for standalone sound files.

import type { ArchiveDocument } from "../../../shared/archives";

/**
 * The content of a standalone file's tab. WSD entries open in Waves. Other
 * files show their one sound, banks or waves. null selects the sound list.
 */
export type FileShows = "sound" | "banks" | "waves" | null;

/** Choose the view that edits the file's stored contents. */
export function fileShows(document: Pick<ArchiveDocument, "file" | "summary">): FileShows {
  if (!document.file) {
    return null;
  }

  if (document.file.kind === "WSD") {
    return "waves";
  }

  const { sound_count: sounds, bank_count: banks } = document.summary;
  if (sounds === 1) {
    return "sound";
  }

  if (sounds > 1) {
    return null;
  }

  return banks > 0 ? "banks" : "waves";
}

/** Return editable archive tabs that can receive a standalone sound file. */
export function addTargets<T extends Pick<ArchiveDocument, "id" | "file" | "readOnly">>(tabs: readonly T[]): T[] {
  return tabs.filter(tab => !tab.file && !tab.readOnly);
}
