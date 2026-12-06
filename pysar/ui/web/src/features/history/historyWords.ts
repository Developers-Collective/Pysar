// Version control's words for edits, branches, versions and changed sounds,
// and its counts in the status bar. The words for patch operations live with
// the patch sheet.

import type { ArchiveVersion, EditHistory } from "../../../shared/sidebar";
import { count, plural } from "../../core/wording/words";
import { type Hints, NAVIGATE } from "../../ui/itemViews/itemStatusWords";
import { versionTime } from "./historyModel";

export const loadFailed = (error: string): string => `Couldn't load the edits. ${error}`;
export const NO_EDITS = "No edits yet. Every change to the archive shows here.";
export const SAVED_GONE = "The saved state is no longer among the edits.";
export const ADDED_TITLE = "Added since the archive was opened";
export const NO_CHANGED_SOUNDS = "No sound changed.";

/** Format changed sound counts as "12" or "12+" while counting continues. */
export const changedCount = (total: number, complete: boolean): string => `${count(total)}${complete ? "" : "+"}`;
export const moreCount = (more: number): string => `${count(more)} more`;

export const editsLabel = (edits: number): string => plural(edits, "edit");
export const renameLabel = (name: string): string => `Rename ${name}`;
export const deleteLabel = (name: string): string => `Delete ${name}`;
export const currentBranch = (name: string): string => `${name}, the current branch`;
export const SAME_VERSION = "These are the same version.";
export const COMPARE_FAILED = "Couldn't compare the versions. Pick them again.";
export const NO_VERSION_CHANGES = "Nothing changed between these versions.";
export const NOTHING_APPLIES = "Nothing in this patch applies to this archive.";

export const RENAME_VERSION_FAILED = "Couldn't rename the version";
export const RESTORE_FAILED = "Couldn't restore the version";
export const REVERT_FAILED = "Couldn't revert the change";
export const RENAME_BRANCH_FAILED = "Couldn't rename the branch";
export const SWITCH_FAILED = "Couldn't switch branch";
export const DELETE_BRANCH_FAILED = "Couldn't delete the branch";

export const versionLabel = (version: ArchiveVersion): string =>
  version.name ?? (version.kind === "opened" ? "Original" : "Saved");

/** Format a version as a Compare choice, like "Saved on main (Today 14:02)". */
export const versionChoice = (version: ArchiveVersion): string =>
  `${versionLabel(version)} on ${version.branch} (${versionTime(version.created)})`;

/**
 * Format edit and sound counts for the status bar of Version control. For
 * example: ["3 edits", "1 undone", "12 sounds changed"].
 */
export function editCounts(history: Pick<EditHistory, "steps" | "current" | "changed">): string[] {
  const counts = [history.steps.length ? plural(history.current, "edit") : "No edits"];
  const undone = history.steps.length - history.current;
  if (undone) {
    counts.push(`${count(undone)} undone`);
  }

  const { total, complete } = history.changed;
  if (total) {
    const counting = complete ? "" : " so far";
    counts.push(`${plural(total, "sound")} changed${counting}`);
  }

  return counts;
}

export const HISTORY_HINTS: Hints = { hints: [NAVIGATE, { keys: "Enter", label: "Go to edit" }] };
