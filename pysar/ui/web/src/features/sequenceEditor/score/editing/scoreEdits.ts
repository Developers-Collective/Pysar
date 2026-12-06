// Plan note edits on the MML text, checked against the score that the text
// played. An edit that would change the timing of the code around it is
// refused.

import { plural } from "../../../../core/wording/words";
import {
  COMMENT,
  type Code,
  MAX_KEY,
  MAX_LENGTH,
  MAX_VELOCITY,
  noteName,
  transposeLine,
  withArgument,
} from "./mmlLines";
import { RunEdit } from "./RunEdit";
import { ScoreSource } from "./ScoreSource";
import type { LineOutcome, MovingNote, NewScoreNote, NoteSource, Outcome, Plan, ScoreFacts } from "./scoreEditTypes";
import {
  EXPRESSION_LENGTH,
  KEY_RANGE,
  LENGTH_RANGE,
  NO_NOTES_SELECTED,
  PITCH_TOO_HIGH,
  PITCH_TOO_LOW,
  RANDOM_LENGTH,
  refuse,
  SURROUNDING_TIMING,
  VARIABLE_LENGTH,
} from "./scoreEditWords";
import { Work } from "./scoreEditWork";

/**
 * The note edits of one text and the score it played. Each edit method
 * returns a plan or a refusal. Nothing is applied.
 */
export class ScoreEditor {
  private readonly source: ScoreSource;
  constructor(text: string, facts: ScoreFacts, dialect = "Wii") {
    this.source = new ScoreSource(text, facts, dialect);
  }

  /** Transpose the notes on lines. Each note keeps its spelling style. */
  transpose(lines: Iterable<number>, semitones: number): Outcome {
    const changed = new Map<number, string>();
    for (const line of new Set(lines)) {
      const code = this.source.code(line);
      if (code.kind !== "note") {
        continue;
      }

      const text = transposeLine(this.source.lines[line - 1]!, semitones);
      if (text === null) {
        return refuse(semitones > 0 ? PITCH_TOO_HIGH : PITCH_TOO_LOW);
      }

      changed.set(line, text);
    }
    if (!changed.size) {
      return refuse("No notes to move");
    }

    return this.lineEdit(
      changed,
      line => ({ line, to: line, delta: 0, semitones }),
      `${plural(changed.size, "line")}: ${semitones > 0 ? "+" : ""}${semitones}`,
    );
  }

  /** Set the velocity of the note on each line. _r and _v never apply to it. */
  velocity(entries: Iterable<{ line: number; velocity: number }>): Outcome {
    const changed = new Map<number, string>();
    const values = new Map<number, number>();
    for (const { line, velocity } of entries) {
      const code = this.source.code(line);
      if (code.kind !== "note") {
        continue;
      }

      const value = Math.max(0, Math.min(MAX_VELOCITY, Math.round(velocity)));
      values.set(line, value);
      if (code.velocity !== value) {
        changed.set(line, withArgument(this.source.lines[line - 1]!, code, 0, value));
      }
    }
    if (!values.size) {
      return refuse("No notes to change");
    }

    if (!changed.size) {
      return refuse("Velocity unchanged.");
    }

    return this.lineEdit(
      changed,
      line => ({ line, to: line, delta: 0, velocity: values.get(line)! }),
      "Velocity changed.",
    );
  }

  private lineEdit(changed: Map<number, string>, outcome: (line: number) => LineOutcome, summary: string): Plan {
    const changes = [...changed]
      .sort((a, b) => a[0] - b[0])
      .map(([line, text]) => {
        const from = this.source.starts[line - 1]!;
        return { from, to: from + this.source.lines[line - 1]!.length, insert: text };
      });
    const lines = [...this.source.lines];
    for (const [line, text] of changed) {
      lines[line - 1] = text;
    }
    return {
      ok: true,
      changes,
      text: lines.join("\n"),
      lines: [...changed.keys()].sort((a, b) => a - b).map(outcome),
      added: [],
      summary,
    };
  }

  /**
   * Set the length in ticks of the note on each line. With notewait on, the
   * waits after each note make up the difference.
   */
  length(entries: Iterable<{ line: number; length: number }>): Outcome {
    const work = new Work(this.source);
    const outcomes: LineOutcome[] = [];
    for (const { line, length } of entries) {
      const code = this.source.code(line);
      if (code.kind !== "note") {
        continue;
      }

      if (code.value) {
        return refuse(code.value === "r" ? RANDOM_LENGTH : VARIABLE_LENGTH);
      }

      if (code.length === null) {
        return refuse(EXPRESSION_LENGTH);
      }

      const ticks = Math.round(length);
      if (ticks < 0 || ticks > MAX_LENGTH) {
        return refuse(LENGTH_RANGE);
      }

      if (ticks === code.length) {
        continue;
      }

      const edit = work.edit(line);
      if (typeof edit === "string") {
        return refuse(edit);
      }

      const failed = edit.setLength(edit.indexOf(line), ticks);
      if (failed) {
        return refuse(failed);
      }

      outcomes.push({ line, to: line, delta: 0, length: ticks });
    }
    if (!outcomes.length) {
      return refuse("Length unchanged.");
    }

    return work.finish(outcomes, [], "Note lengths changed.");
  }

  /** Delete the notes on lines. With notewait on, a wait keeps their time. */
  remove(lines: Iterable<number>): Outcome {
    const work = new Work(this.source);
    const outcomes: LineOutcome[] = [];
    for (const line of new Set(lines)) {
      if (this.source.code(line).kind !== "note") {
        continue;
      }

      const edit = work.edit(line);
      if (typeof edit === "string") {
        return refuse(edit);
      }

      const failed = edit.remove(edit.indexOf(line));
      if (failed) {
        return refuse(failed);
      }

      outcomes.push({ line, to: null, delta: 0 });
    }
    if (!outcomes.length) {
      return refuse(NO_NOTES_SELECTED);
    }

    return work.finish(outcomes, [], `${plural(outcomes.length, "note line")} deleted.`);
  }

  /**
   * Move the notes on lines by delta ticks and by semitones. Each note stays
   * within its own run.
   */
  move(lines: Iterable<number>, delta: number, semitones = 0): Outcome {
    if (!delta) {
      return semitones ? this.transpose(lines, semitones) : refuse("Nothing to move");
    }

    const work = new Work(this.source);
    const moves: MovingNote[] = [];
    for (const line of [...new Set(lines)].sort((a, b) => a - b)) {
      const code = this.source.code(line);
      if (code.kind !== "note") {
        continue;
      }

      const edit = work.edit(line);
      if (typeof edit === "string") {
        return refuse(edit);
      }

      const index = edit.indexOf(line);
      const at = edit.original.at[index];
      if (at === null || at === undefined) {
        return refuse(SURROUNDING_TIMING);
      }

      const text = semitones ? transposeLine(this.source.lines[line - 1]!, semitones) : this.source.lines[line - 1]!;
      if (text === null) {
        return refuse(semitones > 0 ? PITCH_TOO_HIGH : PITCH_TOO_LOW);
      }

      moves.push({ line, edit, piece: edit.pieces[index]!, at, text });
    }
    if (!moves.length) {
      return refuse("No notes to move");
    }

    for (const move of moves) {
      const failed = move.edit.remove(move.edit.pieces.indexOf(move.piece));
      if (failed) {
        return refuse(failed);
      }
    }

    // Process in start order so simultaneous notes keep their order.
    moves.sort((a, b) => a.at - b.at || a.line - b.line);
    for (const move of moves) {
      const failed = move.edit.insert(move.at + delta, move.text, move.line);
      if (failed) {
        return refuse(failed);
      }

      const crossed = move.edit.crossesTranspose(move.piece, move.edit.pieces.find(piece => piece.tag === move.line)!);
      if (crossed) {
        return refuse(crossed);
      }
    }
    const outcomes = moves.map(move => ({
      line: move.line,
      to: null as number | null,
      delta,
      ...(semitones ? { semitones } : {}),
    }));
    return work.finish(
      outcomes,
      [],
      "" +
        plural(moves.length, "note") +
        " moved " +
        (delta > 0 ? "later" : "earlier") +
        " by " +
        Math.abs(delta) +
        " ticks",
      true,
    );
  }

  /**
   * Insert notes. A note's key is the key that the score shows. The written
   * key is that key minus the track's transpose.
   */
  insert(notes: Iterable<NewScoreNote>): Outcome {
    const work = new Work(this.source);
    let tag = -1;
    let count = 0;
    for (const note of notes) {
      const velocity = Math.max(0, Math.min(MAX_VELOCITY, Math.round(note.velocity)));
      const length = Math.max(0, Math.round(note.length));
      const failed = this.placeIn(work, note.track, note.tick, tag--, (edit, offset) => {
        const shift = edit.transposeAt(offset, note.track);
        if (typeof shift === "string") {
          return { reason: shift };
        }

        const key = note.key - shift;
        if (key < 0 || key > MAX_KEY) {
          return { reason: KEY_RANGE };
        }

        return { line: `${edit.indent(offset)}${noteName(key)} ${velocity}, ${length}` };
      });
      if (failed) {
        return refuse(failed);
      }

      count++;
    }
    if (!count) {
      return refuse("No notes to add");
    }

    return work.finish([], [], `${plural(count, "note")} added`);
  }

  /**
   * Insert a line where a track's code is at tick. The line is a note or a
   * command that takes no time, like "volume 80".
   *
   * The line goes into the run that plays at that tick. A wait that spans the
   * tick is split, and the line lands before the notes that start at the
   * tick. plan.placed says how often the line plays.
   */
  placeLine(track: number, tick: number, line: string): Outcome {
    const work = new Work(this.source);
    const code = line.trim();
    const failed = this.placeIn(work, track, tick, -1, (edit, offset) => ({ line: edit.indent(offset) + code }));
    if (failed) {
      return refuse(failed);
    }

    return work.finish([], [], `${code} inserted.`);
  }

  /**
   * Insert a line at the first place from places() that accepts it. text
   * builds the line for a place, or gives the reason the place won't do.
   * Returns the first refusal when no place accepts the line.
   */
  private placeIn(
    work: Work,
    track: number,
    tick: number,
    tag: number,
    text: (edit: RunEdit, offset: number) => { line: string } | { reason: string },
  ): string | undefined {
    const places = this.source.places(track, tick);
    if (typeof places === "string") {
      return places;
    }

    let first: string | undefined;
    for (const place of places) {
      const edit = work.editRun(place.facts);

      // Save the run so that a place that refuses can be rolled back.
      const saved = edit.save();
      const line = text(edit, place.offset);
      const failed = "reason" in line ? line.reason : edit.insert(place.offset, line.line, tag);
      if (!failed) {
        return undefined;
      }

      edit.restore(saved);
      first ??= failed;
    }
    return first ?? SURROUNDING_TIMING;
  }

  /**
   * Copy the notes shift ticks later, into whatever code their track runs at
   * that time.
   */
  duplicate(sources: Iterable<NoteSource>, shift: number): Outcome {
    if (shift <= 0) {
      return refuse("Nothing to copy to");
    }

    const work = new Work(this.source);
    let tag = -1;
    let count = 0;
    const seen = new Set<number>();
    for (const source of sources) {
      if (seen.has(source.line) || this.source.code(source.line).kind !== "note") {
        continue;
      }

      seen.add(source.line);
      const text = this.source.lines[source.line - 1]!;
      const comment = COMMENT.exec(text);
      const code = (comment ? text.slice(0, comment.index) : text).trim();
      const failed = this.placeIn(work, source.track, source.tick + shift, tag--, (edit, offset) => ({
        line: edit.indent(offset) + code,
      }));
      if (failed) {
        return refuse(failed);
      }

      count++;
    }
    if (!count) {
      return refuse("No notes to copy");
    }

    return work.finish([], [], `${plural(count, "note")} copied`);
  }

  code(line: number): Code {
    return this.source.code(line);
  }

  plays(line: number): { count: number; tracks: number[] } {
    return this.source.plays(line);
  }

  can(line: number): {
    time: true | string;
    length: true | string;
    remove: true | string;
  } {
    return this.source.can(line);
  }
}
