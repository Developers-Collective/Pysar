import { MapMode, Text } from "@codemirror/state";
import type { RefObject } from "react";
import type { ScoreModel } from "../scoreModel";
import type { Context, NoteEditingOptions } from "./noteEditingTypes";
import { type DrawnNote, type NoteOverlay } from "./noteOverlay";
import { ScoreEditor } from "./scoreEdits";
import { NO_SCORE, SCORE_UPDATING } from "./scoreEditWords";

interface NoteOverlayState {
  base: ScoreModel;
  doc: Text;
  overlay: NoteOverlay;
}

/**
 * Build the note edit context for the current code, or return why notes can't
 * be edited now.
 *
 * The context maps each note of the score to its line in the current code.
 * The context is cached in context.current. It's built again only when the
 * score, the code or the overlay changes.
 */
export function noteEditContext(inputs: {
  optionsRef: RefObject<NoteEditingOptions>;
  overlay: NoteOverlayState | null;
  context: RefObject<{ key: unknown[]; value: Context | string } | null>;
  trusted: RefObject<{ base: ScoreModel; doc: Text } | null>;
}) {
  const { optionsRef, overlay, context, trusted } = inputs;

  const { model: base, scoreText, dialect } = optionsRef.current;
  const view = optionsRef.current.editor();
  if (!view || !base) {
    return NO_SCORE;
  }

  const known = scoreText();
  if (!known) {
    return SCORE_UPDATING;
  }

  const now = view.state.doc;
  const shown = overlay && overlay.base === base && overlay.doc === now ? overlay.overlay : null;

  // scoreText changes a moment after the model, in the editor's effect. So the
  // doc and the changes of scoreText are part of the cache key too.
  const key = [base, now, shown, dialect, known.doc, known.changes];
  if (context.current && context.current.key.every((each, i) => each === key[i])) {
    return context.current.value;
  }

  const changes = known.changes;
  const from = known.doc;
  const mapped = (line: number) => {
    if (changes.empty) {
      return line;
    }

    if (line < 1 || line > from.lines) {
      return 0;
    }

    const row = from.line(line);
    const start = changes.mapPos(row.from, 1, MapMode.TrackDel);
    const end = changes.mapPos(row.to, -1, MapMode.TrackDel);
    return start === null || end === null ? 0 : now.lineAt(start).number;
  };
  const notes = base.score.notes;
  const lines = new Int32Array(notes.length);
  notes.forEach((note, index) => {
    if (shown?.hidden.has(index)) {
      return;
    }

    lines[index] = shown?.notes.get(index)?.line ?? mapped(note.line);
  });
  const note = (index: number): DrawnNote | null => {
    if (index >= notes.length) {
      return shown?.added[index - notes.length] ?? null;
    }

    if (shown?.hidden.has(index)) {
      return null;
    }

    const edited = shown?.notes.get(index);
    return edited ?? { ...notes[index]!, line: lines[index]! };
  };
  const facts = {
    notes: [
      ...notes.map((each, index) => {
        const drawn = shown?.notes.get(index);
        return {
          track: each.track,
          tick: drawn?.tick ?? each.tick,
          key: drawn?.key ?? each.key,
          velocity: drawn?.velocity ?? each.velocity,
          line: lines[index]!,
        };
      }),
      ...(shown?.added ?? []).map(each => ({
        track: each.track,
        tick: each.tick,
        key: each.key,
        velocity: each.velocity,
        line: each.line,
      })),
    ],
    marks: base.score.marks.map(mark => ({
      track: mark.track,
      tick: mark.tick,
      line: mapped(mark.line),
      kind: mark.kind,
    })),
    truncated: base.score.truncated,
    until: base.score.seconds ? base.tickAt(base.scale) : null,
  };
  const fresh = changes.empty;
  const ours = trusted.current?.base === base && trusted.current.doc === now;
  const value: Context = {
    doc: now,
    editor: new ScoreEditor(now.toString(), facts, dialect),
    lineOf: index => (index >= notes.length ? (shown?.added[index - notes.length]?.line ?? 0) : (lines[index] ?? 0)),
    note,
    timeless: fresh || ours ? null : SCORE_UPDATING,
  };
  context.current = { key, value };
  return value;
}
