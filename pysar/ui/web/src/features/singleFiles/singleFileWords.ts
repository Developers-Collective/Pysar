// Wording for standalone sound files, their status bar and adding one to an
// archive.

import type { SoundFile } from "../../../shared/archives";
import { soundFileName } from "../../core/wording/words";
import type { Hints } from "../../ui/itemViews/itemStatusWords";

export const NO_SOUND = "The file has no sound to show.";
export const NO_ARCHIVE_OPEN = "No archive is open to add it to. Open one first.";
export const ENCODED_ANEW = "Re-encodes if the target console differs.";

/** Format the Add to an archive sheet's title. */
export const addTitle = (title: string): string => `Add ${title} to an archive`;

/** Format a standalone file's status, like ["BFSTM stream file"]. */
export const fileCounts = (file: SoundFile): string[] => [soundFileName(file.format, file.kind)];

export const FILE_HINTS: Hints = { hints: [{ keys: "?", label: "Shortcuts" }] };
