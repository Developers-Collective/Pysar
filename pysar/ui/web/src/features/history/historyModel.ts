// Build the Version control view's edit list from the host's edit history,
// and format its hints, its summary and version times. Rows run from the
// newest edit down to the archive as opened. Each row keeps its history
// position so clicking it can undo or redo up to that point.

import type { EditHistory, SettingChange } from "../../../shared/sidebar";
import { count, plural } from "../../core/wording/words";
import { settingChangeText } from "../patches/patchWording";

export type HistoryRowState = "made" | "current" | "undone";

/** A row of the edit list: an edit, or the archive before the listed edits. */
export interface HistoryRow {
  /** Number of applied edits when this row is current. */
  position: number;
  label: string;

  /** Description of changed settings. Empty when there is nothing to show. */
  detail: string;
  state: HistoryRowState;

  /** Whether this row matches the archive file as saved or opened. */
  saved: boolean;

  /** Whether this row represents the archive before any listed edits. */
  base: boolean;
}

function rowState(position: number, current: number): HistoryRowState {
  if (position === current) {
    return "current";
  }

  return position < current ? "made" : "undone";
}

/** Build the rows from the newest edit down to the archive as opened. */
export function historyRows(history: EditHistory): HistoryRow[] {
  const { steps, current, saved } = history;
  const rows: HistoryRow[] = steps
    .map(step => ({
      position: step.index,
      label: step.description,
      detail: editDetail(step.settings ?? []),
      state: rowState(step.index, current),
      saved: saved === step.index,
      base: false,
    }))
    .reverse();

  rows.push({
    position: 0,
    label: history.trimmed ? "Earlier edits" : "Opened",
    detail: "",
    state: rowState(0, current),
    saved: saved === 0,
    base: true,
  });

  return rows;
}

/**
 * Describe each setting's old and new values with an arrow between them.
 * Return an empty string when the edit set nothing the page can show.
 */
export function editDetail(settings: readonly SettingChange[]): string {
  return settings
    .map(change => {
      const [label, before, after] = settingChangeText(change);
      return `${label} ${before} → ${after}`;
    })
    .join(", ");
}

/**
 * Format what clicking the row at position does, like "Undo 2 edits".
 * current is the number of edits applied now. Return null for the current
 * row.
 */
export function jumpHint(current: number, position: number): string | null {
  const edits = Math.abs(position - current);
  if (!edits) {
    return null;
  }

  return `${position < current ? "Undo" : "Redo"} ${plural(edits, "edit")}`;
}

/**
 * Return the index of the row that a key moves the focus to from row index,
 * or null for a key that doesn't move it. rows is the number of rows. Up and
 * Down stop at the first and last row.
 */
export function stepKey(key: string, index: number, rows: number): number | null {
  if (!rows) {
    return null;
  }

  if (key === "ArrowDown") {
    return Math.min(rows - 1, index + 1);
  }

  if (key === "ArrowUp") {
    return Math.max(0, index - 1);
  }

  if (key === "Home") {
    return 0;
  }

  if (key === "End") {
    return rows - 1;
  }

  return null;
}

/**
 * Format the view header's summary, like "3 edits, 1 undone". Return null
 * when there are no edits.
 */
export function historySummary(history: EditHistory): string | null {
  if (!history.steps.length) {
    return null;
  }

  const undone = history.steps.length - history.current;
  const made = plural(history.current, "edit");
  return undone ? `${made}, ${count(undone)} undone` : made;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Format when a version was made, like "Today 14:02" or "Yesterday 09:13".
 * Older versions show a date, such as "Nov 5, 14:02" or "Nov 5, 2025".
 *
 * seconds counts from the Unix epoch. now defaults to the current time.
 */
export function versionTime(seconds: number, now = new Date()): string {
  const at = new Date(seconds * 1000);
  const hours = String(at.getHours()).padStart(2, "0");
  const minutes = String(at.getMinutes()).padStart(2, "0");
  const clock = `${hours}:${minutes}`;

  const day = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days === 0) {
    return `Today ${clock}`;
  }

  if (days === 1) {
    return `Yesterday ${clock}`;
  }

  const date = `${MONTHS[at.getMonth()]} ${at.getDate()}`;
  if (at.getFullYear() === now.getFullYear()) {
    return `${date}, ${clock}`;
  }

  return `${date}, ${at.getFullYear()}`;
}
