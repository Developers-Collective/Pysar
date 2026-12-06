// Derive archive status and decide which items fit in the status bar. A narrow
// window hides the shortcuts button first. Lower-priority items then move into
// the overflow menu. Problems stay in the bar beside selection and counts.

import type { MidiInputChoice, MidiInputs } from "../../../shared/playing";
import type { ArchiveProblems, EditHistory } from "../../../shared/sidebar";
import { problemCount } from "../../core/workspace/sidebarData";
import { type ProblemGroupCount, problemGroupCounts } from "../../features/problems/problemsModel";

export type StateItemId = "unsaved" | "problems" | "missing" | "jobs" | "midi";

/** State items in display order from left to right. */
export const STATE_ORDER: readonly StateItemId[] = ["unsaved", "problems", "missing", "jobs", "midi"];

/** Higher priorities stay longer. Infinity keeps Problems in the bar. */
export const PRIORITY: Record<StateItemId, number> = {
  problems: Infinity,
  missing: 50,
  unsaved: 40,
  jobs: 30,
  midi: 10,
};

// Readouts stay longer than MIDI input but yield to archive state and jobs.
export const READOUT_PRIORITY = 20;

/**
 * Count history steps between the current and saved positions.
 *
 * A clean archive returns 0. A dirty archive returns null when the count is
 * unknown. That includes edits made outside history and a saved position
 * discarded after undoing and editing again.
 */
export function unsavedEdits(
  dirty: boolean,
  history: Pick<EditHistory, "current" | "saved"> | null | undefined,
): number | null {
  if (!dirty) {
    return 0;
  }

  if (!history || history.saved === null) {
    return null;
  }

  return Math.abs(history.current - history.saved) || null;
}

/** The Problems item's count, worst severity and counts per problem group. */
export interface ProblemsItem {
  count: number;
  severity: "error" | "warning";
  groups: ProblemGroupCount[];
}

/**
 * Summarize the Problems badge count with severity and tooltip groups.
 *
 * Return null before problems are known or when the archive has none.
 */
export function problemsItem(answer: ArchiveProblems | null | undefined): ProblemsItem | null {
  const count = problemCount(answer);
  if (!answer || !count) {
    return null;
  }

  const severity = answer.problems.some(problem => problem.severity === "error") ? "error" : "warning";

  return { count, severity, groups: problemGroupCounts(answer, false) };
}

/**
 * List the connected MIDI device names accepted by the input setting.
 *
 * Return null when MIDI is off or no accepted devices are available.
 */
export function midiDevices(inputs: MidiInputs | null, choice: MidiInputChoice): string[] | null {
  if (!inputs?.available || choice === "off") {
    return null;
  }

  const devices = choice === "all" ? inputs.devices : inputs.devices.filter(device => device === choice.device);

  return devices.length ? devices : null;
}

/** An item's pixel width and priority for staying in the status bar. */
export interface Fitting {
  id: string;
  width: number;
  priority: number;
}

/** Available pixel widths and item priorities for the status bar. */
export interface FitInput {
  /** Pixels left after reserving selection and count widths. */
  available: number;
  items: readonly Fitting[];

  /** The shortcuts button's width in px. Use 0 when the view has no hints. */
  hints: number;

  /** The overflow button's width in pixels. */
  more: number;

  /** Space between items in pixels. */
  gap: number;
}

/** Whether the shortcuts button shows, and the IDs of items in overflow. */
export interface StatusFit {
  hints: boolean;
  overflow: readonly string[];
}

/**
 * Decide whether the shortcuts button fits and list the IDs of items moved
 * into overflow.
 *
 * The button disappears first. Items then leave in ascending priority order.
 * Ties leave from the right. Infinite priority keeps an item in the bar.
 */
export function fitStatus({ available, items, hints, more, gap }: FitInput): StatusFit {
  const hintsWidth = hints ? hints + gap : 0;
  if (rowWidth(items, gap, hintsWidth) <= available) {
    return { hints: hints > 0, overflow: [] };
  }

  if (rowWidth(items, gap, 0) <= available) {
    return { hints: false, overflow: [] };
  }

  const leaving = items.filter(item => item.priority !== Infinity);
  leaving.sort((a, b) => a.priority - b.priority || items.indexOf(b) - items.indexOf(a));

  const kept = [...items];
  const overflow: string[] = [];
  for (const item of leaving) {
    kept.splice(kept.indexOf(item), 1);
    overflow.push(item.id);
    if (rowWidth(kept, gap, more + gap) <= available) {
      break;
    }
  }

  return { hints: false, overflow };
}

// Width in px of the items with a gap after each, plus extra.
function rowWidth(items: readonly Fitting[], gap: number, extra: number): number {
  let width = extra;
  for (const item of items) {
    width += item.width + gap;
  }

  return width;
}
