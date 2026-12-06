import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { clamp, isMac } from "../../../../core/common";
import type { GestureContext } from "./gestureTypes";
import type { NoteGestures } from "./noteGestures";

export function noteGestureKey(
  gestures: NoteGestures,
  event: ReactKeyboardEvent<HTMLElement>,
  context: GestureContext,
): boolean {
  const { editing, model, selected } = context;
  const command = isMac() ? event.metaKey : event.ctrlKey;
  if (event.key === "Escape" && gestures.cancel(context)) {
    return true;
  }

  if (command && event.key.toLowerCase() === "a") {
    // Select every note on the tracks of the selected notes. With nothing
    // selected, select every note of the expanded lanes.
    const tracks = new Set(
      selected.size
        ? [...selected].map(index => model.score.notes[index]?.track)
        : context.rows.filter(row => row.expanded).map(row => row.track.track),
    );
    const notes = context.rows.filter(row => tracks.has(row.track.track)).flatMap(row => row.track.notes);
    if (!notes.length) {
      return false;
    }

    context.select(notes, "replace");
    return true;
  }
  if (!selected.size || editing.off) {
    return false;
  }

  const targets = [...selected].filter(index => model.score.notes[index] && !model.score.notes[index]!.hidden);
  if (!targets.length) {
    return false;
  }

  const say = (failed: string | null) => {
    if (failed) {
      context.hint(null);
    }
  };
  if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !command && !event.altKey) {
    const semitones = (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 12 : 1);
    const failed = editing.apply({ kind: "transpose", notes: targets, semitones });
    const first = model.score.notes[targets[0]!]!;
    if (!failed && context.auditioning) {
      context.audition(
        first.track,
        clamp(first.key + semitones, 0, 127),
        first.velocity,
        Math.min(0.35, first.end - first.at),
      );
    }
    say(failed);
    return true;
  }
  if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && !command && !event.altKey) {
    const step = event.shiftKey ? model.barTicks : Math.max(1, context.step);
    say(
      editing.apply({
        kind: "move",
        notes: targets,
        delta: event.key === "ArrowRight" ? step : -step,
        semitones: 0,
      }),
    );
    return true;
  }
  if ((event.key === "Backspace" || event.key === "Delete") && !command) {
    const failed = editing.apply({ kind: "remove", notes: targets });
    if (!failed) {
      context.select([], "replace");
    }
    return true;
  }
  if (command && !event.shiftKey && event.key.toLowerCase() === "d") {
    // Duplicate right after the selection's span, rounded to the grid.
    let first = Infinity;
    let last = -Infinity;
    for (const index of targets) {
      const note = model.score.notes[index]!;
      const length = editing.info(index)?.length ?? Math.round(model.tickAt(note.end) - model.tickAt(note.at));
      first = Math.min(first, note.tick);
      last = Math.max(last, note.tick + Math.max(1, length));
    }
    const step = Math.max(1, context.step);
    const shift = Math.max(step, Math.ceil((last - first) / step) * step);
    editing.apply({ kind: "duplicate", notes: targets, shift });
    return true;
  }
  return false;
}
