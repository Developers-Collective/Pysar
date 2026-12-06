// Explanations and errors for archive problems, and their counts in the
// status bar. Grouping and severity belong to the problems model. File search
// results use the missing files wording.

import type { ProblemKind } from "../../../shared/sidebar";
import { count } from "../../core/wording/words";
import { type Hints, NAVIGATE } from "../../ui/itemViews/itemStatusWords";
import type { ProblemGroupCount } from "./problemsModel";

export const CHECKING = "Checking…";

export const SEARCH_FOLDER_TITLE =
  "Find the missing files in a folder and its subfolders to play them. The archive keeps its paths.";

/** Describe locating a missing file, for the Locate button's tooltip. */
export const locateTitle = (path: string): string =>
  `Pick the file for ${path}. It plays until the tab closes and the archive keeps its path.`;
export const locateLabel = (noun: string, sound: string | undefined, path: string): string =>
  sound ? `Locate the ${noun} of ${sound}` : `Locate ${path}`;
export const showMoreOf = (more: number, total: number): string => `Show ${count(more)} more of ${count(total)}`;

/** The checklist line of each check that found nothing. */
export const PASSED_CHECKS: Record<ProblemKind, string> = {
  unsaveable: "No save errors found",
  memory: "No memory growth",
  missingFile: "No missing files",
  unreadable: "No unreadable sounds",
  empty: "No empty sounds",
};

/** The save check's line for a read-only archive. Pysar never saves those. */
export const READ_ONLY_CHECK = "The archive has no errors. Pysar doesn't save archives of this kind.";

export const MEMORY_DESCRIPTION = "JAudio2 files that grew or banks whose waves are limited to specific scenes";
export const EMPTY_SOUND_DESCRIPTION = "Sounds that play nothing at all: games keep many on purpose";

/**
 * Format the view's error when the checks fail: "Couldn't check the archive:"
 * followed by the host's reason.
 */
export const checkFailed = (error: string): string => `Couldn't check the archive: ${error}`;

/**
 * Format the Problems view's groups as counts for the status bar, like
 * ["111 missing stream files", "30 empty sounds"]. While the check runs, a
 * last entry reads Checking with an ellipsis.
 */
export function problemCounts(groups: readonly ProblemGroupCount[], complete: boolean): string[] {
  const counts = groups.map(group => `${count(group.count)} ${group.title.toLowerCase()}`);
  if (!complete) {
    counts.push(CHECKING);
    return counts;
  }

  return counts.length ? counts : ["No problems"];
}

export const PROBLEM_HINTS: Hints = { hints: [NAVIGATE, { keys: "Enter", label: "Show" }] };
