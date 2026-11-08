// Rows for the History view (views/HistoryView.tsx) from the host's EditHistory
// (shared/sidebar.ts).
//
// Newest edit first, with the archive as opened at the bottom. Rows above the current one are
// undone edits and show dimmed. Clicking a row undoes or redoes up to it as one step
// (desktop.jumpToHistory).
import type { EditHistory, SettingChange } from "../../shared/sidebar";
import { settingChangeText } from "../views/patchWording";

export type HistoryRowState = "made" | "current" | "undone";

export interface HistoryRow {
  /** Number of edits applied at this row */
  position: number;
  label: string;
  /** What the edit set (editDetail()), empty if nothing to show */
  detail: string;
  state: HistoryRowState;
  /** The archive's file matches this row, as saved or opened */
  saved: boolean;
  /** The archive before any listed edit */
  base: boolean;
}

/** Newest edit first, the opened archive last */
export function historyRows(history: EditHistory): HistoryRow[] {
  const { steps, current, saved } = history;
  const state = (position: number): HistoryRowState => position === current ? "current" : position < current ? "made" : "undone";
  const rows: HistoryRow[] = steps.map(step => ({ position: step.index, label: step.description, detail: editDetail(step.settings ?? []),
    state: state(step.index), saved: saved === step.index, base: false })).reverse();
  rows.push({ position: 0, label: history.trimmed ? "Earlier edits" : "Opened", detail: "", state: state(0), saved: saved === 0, base: true });
  return rows;
}

/** What an edit set, like "Pitch 1 → 2, Pan 64 → 20". Empty when it set nothing the page can show. */
export function editDetail(settings: readonly SettingChange[]): string {
  return settings.map(change => {
    const [label, before, after] = settingChangeText(change);
    return `${label} ${before} → ${after}`;
  }).join(", ");
}

/** Row hint for jumping from current to position, like "Undo 2 edits". null for the current
    row. */
export function jumpHint(current: number, position: number): string | null {
  const count = Math.abs(position - current);
  if (!count) return null;
  return `${position < current ? "Undo" : "Redo"} ${count === 1 ? "1 edit" : `${count.toLocaleString("en-US")} edits`}`;
}

/** Row index a key moves focus to, or null for a key that doesn't move it. Doesn't wrap. */
export function stepKey(key: string, index: number, count: number): number | null {
  if (!count) return null;
  if (key === "ArrowDown") return Math.min(count - 1, index + 1);
  if (key === "ArrowUp") return Math.max(0, index - 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** Header summary like "3 edits, 1 undone". null without edits. */
export function historySummary(history: EditHistory): string | null {
  if (!history.steps.length) return null;
  const undone = history.steps.length - history.current;
  const made = `${history.current.toLocaleString("en-US")} ${history.current === 1 ? "edit" : "edits"}`;
  return undone ? `${made}, ${undone.toLocaleString("en-US")} undone` : made;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** When a version was made, like "Today 14:02", "Yesterday 09:13", "Nov 5, 14:02" or "Nov 5, 2025"

    seconds is since the epoch. now defaults to the current time. */
export function versionTime(seconds: number, now = new Date()): string {
  const at = new Date(seconds * 1000);
  const clock = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days === 0) return `Today ${clock}`;
  if (days === 1) return `Yesterday ${clock}`;
  const date = `${MONTHS[at.getMonth()]} ${at.getDate()}`;
  return at.getFullYear() === now.getFullYear() ? `${date}, ${clock}` : `${date}, ${at.getFullYear()}`;
}
