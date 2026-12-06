// Describe missing external files and the results of locating them. The sound
// list, the player and the Problems view share these counts and explanations.

import type { ExternalFiles } from "../../../shared/archives";
import type { FileSearchResult, MissingFile, MissingFileKind } from "../../../shared/playback";
import { countedFiles, fileKind as kindNoun, noun as nounFor, count as number } from "../../core/wording/words";

// The order in which the kinds are listed, the most common kind first.
const ORDER: readonly MissingFileKind[] = ["stream", "waveArchive", "bank", "sequence", "waveSound", "file"];

const FILE_SEARCH_LOCATIONS = "Pysar looked next to the archive, in the game's folder and in folders picked before.";
const FIND_FOLDER_DESCRIPTION = "Find… searches a folder and its subfolders. The archive keeps its paths.";

/** The player's words for a missing file that a sound needs. */
export interface MissingFileText {
  /** Like "Missing wave archive". The path goes after it in monospace. */
  lead: string;
  path: string;

  /** The lead and the path together, for a tooltip or a screen reader. */
  text: string;
}

/** Return the player's words for a missing file, like "Missing stream file". */
export function missingFileText(file: MissingFile): MissingFileText {
  const lead = `Missing ${kindNoun(file.kind)}`;

  return { lead, path: file.storedPath, text: `${lead} ${file.storedPath}` };
}

/**
 * Return the kinds of the missing files, each with how many files of it are
 * missing. The kinds come in ORDER. Kinds with none missing are left out.
 */
function missingKinds(files: ExternalFiles): [MissingFileKind, number][] {
  const kinds: [MissingFileKind, number][] = [];
  for (const kind of ORDER) {
    const missing = files.kinds[kind] ?? 0;
    if (missing > 0) {
      kinds.push([kind, missing]);
    }
  }

  return kinds;
}

/**
 * Return the noun for the missing files. All of one kind gives the kind's
 * noun, like "stream files". Several kinds give "files". count picks the
 * singular or the plural.
 */
function noun(files: ExternalFiles, count = files.missing): string {
  const kinds = missingKinds(files);
  const [only] = kinds;

  return only && kinds.length === 1 ? kindNoun(only[0], count) : nounFor(count, "file");
}

/** The words of the missing-files pill in the list heading. */
export interface MissingFilesPill {
  /** Formatted missing file count, like "111". */
  count: string;

  /**
   * Like "stream files missing" after the count, or "files missing" for
   * several kinds. Narrow headings drop it to "missing".
   */
  noun: string;

  /** Button label: Find or Finding with an ellipsis, depending on progress. */
  action: string;

  /**
   * Accessible label combining the count and action, like "111 stream files
   * missing. Find them in a folder".
   */
  label: string;
}

/** Build the pill when files are missing or a search runs. Otherwise null. */
export function missingFilesPill(files: ExternalFiles, busy: boolean): MissingFilesPill | null {
  const { missing } = files;
  if (missing <= 0 && !busy) {
    return null;
  }

  const words = `${noun(files)} missing`;
  const count = number(missing);
  if (busy) {
    return { count, noun: words, action: "Finding…", label: `${count} ${words}. Finding them` };
  }

  return { count, noun: words, action: "Find…", label: `${count} ${words}. Find them in a folder` };
}

/**
 * Return the pill's tooltip: how many files of which kinds are missing, where
 * Pysar looked and what Find does.
 *
 * The host looks up the stored paths without regard to case. It searches the
 * archive and game folders and the folders that the user picked before.
 */
export function missingFilesHint(files: ExternalFiles, archivePath: string): string {
  const of = files.total > files.missing ? ` of ${number(files.total)}` : "";
  const subject = `${number(files.missing)}${of} ${noun(files, of ? files.total : files.missing)}`;
  const where = files.missing === 1 ? "isn't at the path" : "aren't at the paths";
  const lines = [`${subject} ${where} the archive stores.`];

  const kinds = missingKinds(files);
  if (kinds.length > 1) {
    for (const [kind, count] of kinds) {
      lines.push(countedFiles(kind, count));
    }
  }

  lines.push(FILE_SEARCH_LOCATIONS, `Archive: ${archivePath}`, FIND_FOLDER_DESCRIPTION);

  return lines.join("\n");
}

/** Format a file search result, or return null when no toast is needed. */
export function findResult(result: FileSearchResult): { text: string; error: boolean } | null {
  if (!result || result === true) {
    return null;
  }

  if ("error" in result) {
    return { text: result.error, error: true };
  }

  const matched = number(result.matched);
  const total = number(result.total);
  let found = `Found ${matched} of ${total} missing ${nounFor(result.total, "file")}.`;
  if (result.total === 1 && result.matched === 1) {
    found = "Found the missing file.";
  } else if (result.total > 0 && result.matched === result.total) {
    found = `Found all ${total} missing files.`;
  }

  if (result.ambiguous) {
    found += ` ${number(result.ambiguous)} fit several files of the same name: locate those one by one.`;
  }

  return { text: found, error: false };
}
