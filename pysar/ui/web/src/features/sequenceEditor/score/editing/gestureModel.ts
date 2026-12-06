import { clamp } from "../../../../core/common";
import { keysHeight, type Row } from "../drawingModel";
import { visibleNotes } from "../scoreModel";
import type { Gesture, GestureContext } from "./gestureTypes";

/**
 * Whether the pointer is on the end handle of a note in an open lane. A note
 * narrower than 10px has no handle.
 */
export function nearEnd(context: GestureContext, row: Row, index: number, clientX: number): boolean {
  const note = context.model.score.notes[index]!;
  const width = (note.end - note.at) * context.zoom;
  const time = context.timeAt(clientX);
  return width >= 10 && Math.abs((note.end - time) * context.zoom) <= EDGE_PX && row.expanded;
}

/** The note whose velocity bar is under the pointer. */
export function barAt(context: GestureContext, row: Row, clientX: number): number | null {
  const time = context.timeAt(clientX);
  const slack = 5 / context.zoom;
  let best: number | null = null;
  let distance = Infinity;
  for (const index of visibleNotes(context.model, row.track, time - slack, time + slack)) {
    const note = context.model.score.notes[index]!;
    const d = Math.abs(note.at - time) - (context.selected.has(index) ? slack / 2 : 0);
    if (Math.abs(note.at - time) <= slack && d < distance) {
      distance = d;
      best = index;
    }
  }
  return best;
}

/** The semitones that a vertical drag moves the gesture's notes by. */
export function semitonesOf(gesture: Gesture, context: GestureContext, clientY: number): number {
  const semitones = Math.round((gesture.y - clientY) / keyHeightOf(gesture.row));

  // Clamp so every picked note stays within 0-127.
  let low = -127;
  let high = 127;
  for (const target of gesture.targets) {
    const note = context.model.score.notes[target];
    if (!note) {
      continue;
    }

    low = Math.max(low, -note.key);
    high = Math.min(high, 127 - note.key);
  }
  return clamp(semitones, low, high);
}

// A press turns into a drag once the pointer moves this many px.
export const DRAG_PX = 4;

// A move drag changes the time only after this many px sideways. Below that,
// the drag changes only the key.
export const TIME_PX = 6;

// The end handle of a note reaches this many px to either side of its end.
const EDGE_PX = 5;

export const keyHeightOf = (row: Row) => keysHeight(row) / (row.track.high - row.track.low + 1);

export const keyAt = (row: Row, y: number) => clamp(row.track.high - Math.floor(y / keyHeightOf(row)), 0, 127);
