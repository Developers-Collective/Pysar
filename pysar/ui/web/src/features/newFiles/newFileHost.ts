// Host RPC calls and menu events of the New stream file, New wave file and
// New archive sheets (pysar/ui/sessions/new_files.py).

import { host, on } from "../../core/hostBridge";
import type {
  ArchiveFormatChoice,
  NewFileAudio,
  NewFileChoices,
  NewFileKind,
  NewFileRequest,
  NewKind,
} from "./newFileModel";

/** The new tab's ID, or why nothing was made. */
interface Opened {
  id?: string;
  error?: string;
  details?: string;
}

const REQUESTS: Record<NewKind, string> = {
  stream: "desktop.newStreamFileRequested",
  wave: "desktop.newWaveFileRequested",
  archive: "desktop.newArchiveRequested",
};

/**
 * Ask for one of the New sheets from the page itself, like the start page's
 * New archive does. The sheets' host hears it as it hears the File menu.
 */
export function requestNew(kind: NewKind): void {
  window.dispatchEvent(new CustomEvent("gui:event", { detail: { name: REQUESTS[kind], payload: {} } }));
}

export const newFilesHost = {
  choices: (kind: NewFileKind) => host<NewFileChoices>("getNewFileChoices", kind),

  /**
   * Read the audio file for a new file. Without path, the host first opens a
   * file picker. Resolves to null when the user cancels the picker.
   */
  readAudio: (path?: string) => host<NewFileAudio | null>("readNewFileAudio", ...(path ? [path] : [])),

  /** Make the file in a new tab. Resolves to its ID or an error. */
  make: (request: NewFileRequest) => host<Opened>("makeNewFile", request),
  archiveChoices: () => host<{ formats: ArchiveFormatChoice[] }>("getNewArchiveChoices"),

  /** Make an empty archive of a format's value in a new tab. */
  makeArchive: (format: string) => host<Opened>("makeNewArchive", format),

  /**
   * Listen for the File menu's New items and the commands of the same name.
   * Call the returned function to stop listening.
   */
  onRequested(listener: (kind: NewKind) => void): () => void {
    const stops = (Object.keys(REQUESTS) as NewKind[]).map(kind => on(REQUESTS[kind], () => listener(kind)));

    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  },
};
