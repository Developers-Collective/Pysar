import { ChangeSet, Text } from "@codemirror/state";
import type { RefObject } from "react";
import type { Context, NoteEditingOptions } from "./noteEditingTypes";
import { type DrawnNote, emptyOverlay, type NoteOverlay } from "./noteOverlay";
import { type Plan } from "./scoreEditTypes";

/**
 * The overlay that shows a planned edit before the edit's score arrives.
 *
 * The overlay builds on previous. previous holds the edits that still wait for
 * their score. Each note takes the line, tick, key, velocity and length that
 * the plan gives the note's line. Removed notes are hidden, and the plan's new
 * notes are added.
 */
export function noteEditOverlay(
  context: {
    optionsRef: RefObject<NoteEditingOptions>;
  },
  planned: Plan,
  found: Context,
  previous: NoteOverlay | null,
) {
  const { optionsRef } = context;

  const base = optionsRef.current.model!;
  const next: NoteOverlay = previous
    ? {
        ...previous,
        notes: new Map(previous.notes),
        hidden: new Set(previous.hidden),
        added: [...previous.added],
      }
    : emptyOverlay();
  const changes = ChangeSet.of(planned.changes, found.doc.length);
  const after = Text.of(planned.text.split("\n"));
  const remap = (line: number) =>
    line < 1 || line > found.doc.lines ? 0 : after.lineAt(changes.mapPos(found.doc.line(line).from, 1)).number;
  const indexes = new Map<number, number[]>();
  const count = base.score.notes.length;
  for (let index = 0; index < count + next.added.length; index++) {
    if (next.hidden.has(index)) {
      continue;
    }

    const line = found.lineOf(index);
    if (!line) {
      continue;
    }

    const list = indexes.get(line);
    if (list) {
      list.push(index);
    } else {
      indexes.set(line, [index]);
    }
  }
  for (const [index, note] of next.notes) {
    next.notes.set(index, { ...note, line: remap(note.line) });
  }
  next.added = next.added.map(note => ({ ...note, line: remap(note.line) }));
  const outcomes = new Map(planned.lines.map(outcome => [outcome.line, outcome]));
  for (const [line, outcome] of outcomes) {
    for (const index of indexes.get(line) ?? []) {
      const was = found.note(index);
      if (!was) {
        continue;
      }

      if (outcome.to === null) {
        if (index >= count) {
          next.added[index - count] = { ...was, line: 0, end: was.at };
        } else {
          next.hidden.add(index);
          next.notes.delete(index);
        }
        continue;
      }
      const tick = was.tick + outcome.delta;
      const at = base.timeAt(tick);
      const note: DrawnNote = {
        ...was,
        tick,
        at,
        end: was.end + at - was.at,
        key: was.key + (outcome.semitones ?? 0),
        line: outcome.to,
      };
      if (outcome.velocity !== undefined) {
        note.velocity = outcome.velocity;
      }
      if (outcome.length !== undefined) {
        note.end = Math.max(at, base.timeAt(tick + outcome.length));
      }
      if (index >= count) {
        next.added[index - count] = note;
      } else {
        next.notes.set(index, note);
      }
    }
  }
  const step = base.score.timebase / 4;
  for (const added of planned.added) {
    const at = base.timeAt(added.tick);
    next.added.push({
      track: added.track,
      tick: added.tick,
      at,
      end: base.timeAt(added.tick + (added.length || step)),
      key: added.key,
      velocity: added.velocity,
      line: added.line,
    });
  }
  next.added = next.added.filter(note => note.line > 0);
  next.at = performance.now();
  return next;
}
