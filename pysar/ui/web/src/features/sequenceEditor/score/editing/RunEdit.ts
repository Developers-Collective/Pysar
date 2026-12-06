import { plural } from "../../../../core/wording/words";
import { COMMENT, indentOf, parseLine, withArgument } from "./mmlLines";
import { runTextChanges } from "./runTextChanges";
import { advance, certain, timelineOf } from "./runTimeline";
import { runTransposeAt } from "./runTranspose";
import type { ScoreSource } from "./ScoreSource";
import type { Piece, Run, RunFacts, Timeline } from "./scoreEditTypes";
import {
  NONZERO_COMMAND_DURATION,
  NOTE_POSITION_UNAVAILABLE,
  NOTEWAIT_INSERT,
  noteWaitMismatch,
  ONLY_NOTES_HERE,
  POSITION_AFTER_SECTION,
  POSITION_BEFORE_SECTION,
  PRECEDING_NOTE_WAIT,
  SUBSEQUENT_TIMING,
  SURROUNDING_TIMING,
  SURROUNDING_TIMING_CHANGED,
  TRANSPOSE_CROSSING,
  uncounted,
  WAIT_LENGTH_UNKNOWN,
  WAIT_UNKNOWN,
  ZERO_NOTE_WAIT,
} from "./scoreEditWords";

/**
 * One straight run of code, held as one piece per line for an edit to change.
 * Offsets count ticks from the run's start. The edit methods return undefined
 * when they worked, or the reason they couldn't.
 */
export class RunEdit {
  readonly facts: RunFacts;
  readonly run: Run;
  readonly pieces: Piece[];
  readonly original: Timeline;
  readonly editor: ScoreSource;
  private readonly before: Piece[];
  constructor(editor: ScoreSource, facts: RunFacts) {
    this.editor = editor;
    this.facts = facts;
    this.run = facts.run;
    this.pieces = editor.piecesOf(facts.run);
    this.before = this.pieces.map(piece => ({ ...piece }));
    this.original = timelineOf(this.before, facts.entry);
  }
  timeline(entry = this.facts.entry): Timeline {
    return timelineOf(this.pieces, entry);
  }
  indexOf(line: number): number {
    return this.pieces.findIndex(piece => piece.line === line && !piece.added);
  }
  save(): Piece[] {
    return this.pieces.map(piece => ({ ...piece }));
  }
  restore(saved: Piece[]) {
    this.pieces.splice(0, this.pieces.length, ...saved);
  }

  /**
   * The indentation for a new line at offset. The new line copies the last
   * code line that starts at or before offset.
   */
  indent(offset: number): string {
    const timeline = this.timeline();
    let found = "";
    this.pieces.forEach((piece, i) => {
      if (piece.removed || piece.code.kind === "blank" || piece.code.kind === "label") {
        return;
      }

      if (!found || (timeline.at[i] ?? Infinity) <= offset) {
        found = indentOf(piece.text);
      }
    });
    return found || "    ";
  }

  private setText(index: number, text: string) {
    const piece = this.pieces[index]!;
    piece.text = text;
    piece.code = parseLine(text);
    piece.edited = true;
  }
  private setWait(index: number, ticks: number) {
    const piece = this.pieces[index]!;
    if (ticks <= 0) {
      this.drop(index);
      return;
    }
    this.setText(index, withArgument(piece.text, piece.code, 0, ticks));
  }
  private drop(index: number) {
    if (this.pieces[index]!.added) {
      this.pieces.splice(index, 1);
    } else {
      this.pieces[index]!.removed = true;
    }
  }

  /**
   * The next piece from index in step's direction that isn't removed, or -1.
   * With blank, the search also skips blank lines and comments.
   */
  private next(index: number, step: 1 | -1, blank: boolean): number {
    for (let i = index + step; i >= 0 && i < this.pieces.length; i += step) {
      const piece = this.pieces[i]!;
      if (piece.removed || (blank && piece.code.kind === "blank")) {
        continue;
      }

      return i;
    }
    return -1;
  }
  private isWait = (index: number) => index >= 0 && this.pieces[index]!.code.kind === "wait";

  /** Take ticks from the waits that start at index. */
  private take(index: number, ticks: number): string | undefined {
    const waits: number[] = [];
    let sum = 0;
    for (let i = this.next(index - 1, 1, true); this.isWait(i) && sum < ticks; i = this.next(i, 1, true)) {
      waits.push(i);
      sum += this.pieces[i]!.code.ticks!;
    }
    if (sum < ticks) {
      return noteWaitMismatch(plural(sum, "tick"), ticks);
    }

    let left = ticks;
    const used: number[] = [];
    for (const i of waits) {
      const wait = this.pieces[i]!.code.ticks!;
      if (wait <= left) {
        left -= wait;
        used.push(i);
      } else {
        this.setWait(i, wait - left);
        left = 0;
      }
      if (!left) {
        break;
      }
    }
    for (const i of used.reverse()) {
      this.drop(i);
    }
    return undefined;
  }

  /**
   * Add ticks to the wait at index, or insert a wait there. A new wait copies
   * the indentation of reference.
   */
  private give(index: number, ticks: number, reference: Piece) {
    const next = this.next(index - 1, 1, true);
    if (this.isWait(next)) {
      this.setWait(next, this.pieces[next]!.code.ticks! + ticks);
      return;
    }
    const text = `${indentOf(reference.text) || "    "}wait ${ticks}`;
    this.pieces.splice(index, 0, { line: null, text, code: parseLine(text), added: true });
  }

  /**
   * Insert a line at offset. The line is a note or a command that takes no
   * time (placeLine()). tag marks the new piece for finding its line later.
   *
   * The line goes after the commands that start at offset and before what
   * waits from there. A command also goes before the notes that start at
   * offset. Those notes then play with the command. A wait that spans offset
   * is split in two.
   */
  insert(offset: number, text: string, tag: number): string | undefined {
    const code = parseLine(text);
    if (code.kind === "switch" || code.cut === "switch") {
      return NOTEWAIT_INSERT;
    }

    if (code.kind !== "note" && code.kind !== "other") {
      return code.kind === "wait" || code.kind === "cut" ? NONZERO_COMMAND_DURATION : ONLY_NOTES_HERE;
    }

    if (offset < 0) {
      return POSITION_BEFORE_SECTION;
    }

    const command = code.kind === "other";
    const timeline = this.timeline();
    let index = -1;
    let split: { first: number; second: number } | null = null;
    for (let i = 0; i < this.pieces.length; i++) {
      const piece = this.pieces[i]!;
      if (piece.removed) {
        continue;
      }

      const at = timeline.at[i]!;
      if (at === null) {
        return SURROUNDING_TIMING;
      }

      if (piece.code.kind === "cut") {
        if (offset === at) {
          index = i;
          break;
        }
        return POSITION_AFTER_SECTION;
      }
      if (command && piece.code.kind === "note" && offset === at) {
        index = i;
        break;
      }
      const ticks = advance(piece.code, timeline.state[i]!);
      if (ticks === null) {
        if (offset === at) {
          index = i;
          break;
        }
        return SURROUNDING_TIMING;
      }
      if (ticks > 0) {
        if (offset === at) {
          index = i;
          break;
        }
        if (offset < at + ticks) {
          if (piece.code.kind !== "wait") {
            return PRECEDING_NOTE_WAIT;
          }

          index = i;
          split = { first: offset - at, second: at + ticks - offset };
          break;
        }
      }
    }
    if (index < 0) {
      if (timeline.end !== offset) {
        return POSITION_AFTER_SECTION;
      }

      index = this.pieces.length;
    }
    const state = index < this.pieces.length ? timeline.state[index]! : timeline.last;
    if (state === null && !command) {
      return WAIT_UNKNOWN;
    }

    if (state && !command && !certain(code)) {
      return code.length === 0 ? ZERO_NOTE_WAIT : WAIT_LENGTH_UNKNOWN;
    }

    const note: Piece = { line: null, text, code, added: true, intended: offset, tag };
    let after: number;
    if (split) {
      const wait = this.pieces[index]!;
      this.setWait(index, split.first);
      const rest = `${indentOf(wait.text) || "    "}wait ${split.second}`;
      this.pieces.splice(index + 1, 0, note, { line: null, text: rest, code: parseLine(rest), added: true });
      after = index + 2;
    } else {
      this.pieces.splice(index, 0, note);
      after = index + 1;
    }
    return state && !command ? this.take(after, code.length!) : undefined;
  }

  /**
   * Remove the note at index. With notewait on, the note's length stays in the
   * run. A wait next to the note grows by that length, or a new wait takes the
   * note's place. With notewait off, the waits on both sides merge.
   */
  remove(index: number): string | undefined {
    const piece = this.pieces[index]!;
    const state = this.timeline().state[index]!;
    if (state === null) {
      return WAIT_UNKNOWN;
    }

    if (!state) {
      piece.removed = true;

      // Merge the waits on either side.
      const before = this.next(index, -1, false);
      const after = this.next(index, 1, false);
      if (this.isWait(before) && this.isWait(after)) {
        const ticks = this.pieces[before]!.code.ticks! + this.pieces[after]!.code.ticks!;
        this.drop(after);
        this.setWait(before, ticks);
      }
      return undefined;
    }
    if (!certain(piece.code)) {
      return uncounted(piece.code);
    }

    const ticks = piece.code.length!;
    const before = this.next(index, -1, false);
    const after = this.next(index, 1, false);
    if (this.isWait(after)) {
      piece.removed = true;
      this.setWait(after, this.pieces[after]!.code.ticks! + ticks);
    } else if (this.isWait(before)) {
      piece.removed = true;
      this.setWait(before, this.pieces[before]!.code.ticks! + ticks);
    } else {
      const comment = COMMENT.exec(piece.text);
      piece.removed = true;
      const text = `${indentOf(piece.text) || "    "}wait ${ticks}${
        comment ? ` ${piece.text.slice(comment.index).trimStart()}` : ""
      }`;
      this.pieces.splice(index + 1, 0, { line: null, text, code: parseLine(text), added: true });
    }
    return undefined;
  }

  /**
   * Set the length of the note at index. With notewait on, the waits after
   * the note make up the difference.
   */
  setLength(index: number, ticks: number): string | undefined {
    const piece = this.pieces[index]!;
    const state = this.timeline().state[index]!;
    if (state === null) {
      return WAIT_UNKNOWN;
    }

    const old = piece.code.length!;
    if (state && !certain(piece.code)) {
      return uncounted(piece.code);
    }

    if (state && ticks === 0) {
      return ZERO_NOTE_WAIT;
    }

    this.setText(index, withArgument(piece.text, piece.code, 1, ticks));
    if (!state) {
      return undefined;
    }

    return ticks > old ? this.take(index + 1, ticks - old) : (this.give(index + 1, old - ticks, piece), undefined);
  }

  /**
   * Refuse a move from one piece to another across a transpose command. The
   * moved note's key would change.
   */
  crossesTranspose(from: Piece, to: Piece): string | undefined {
    const a = this.pieces.indexOf(from);
    const b = this.pieces.indexOf(to);
    for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++) {
      const piece = this.pieces[i]!;
      if (!piece.removed && piece.code.transpose !== undefined) {
        return TRANSPOSE_CROSSING;
      }
    }
    return undefined;
  }

  /**
   * The track's transpose at offset, or the reason it can't be known.
   *
   * The score's notes between the transpose commands around offset give the
   * transpose: a note's played key minus its written key. Without such notes,
   * the transpose command before offset gives the value. A text without
   * transpose commands gives 0.
   */
  transposeAt(offset: number, track: number): number | string {
    return runTransposeAt(this, offset, track);
  }

  /**
   * Check that the edit kept the run's timing. Every line that isn't a wait
   * keeps its start and its notewait state. The run keeps its end. An added
   * note starts where it was meant to.
   */
  verify(): string | undefined {
    const entries = this.facts.entry === null && this.facts.same ? [true, false] : [this.facts.entry];
    for (const entry of entries) {
      const before = timelineOf(this.before, entry);
      const after = timelineOf(this.pieces, entry);
      if (before.end !== after.end) {
        return SUBSEQUENT_TIMING;
      }

      for (let i = 0; i < this.pieces.length; i++) {
        const piece = this.pieces[i]!;
        if (piece.removed) {
          continue;
        }

        if (piece.added) {
          if (piece.intended !== undefined && after.at[i] !== piece.intended) {
            return NOTE_POSITION_UNAVAILABLE;
          }

          continue;
        }
        if (piece.code.kind === "wait" || piece.code.kind === "blank") {
          continue;
        }

        const was = this.before.findIndex(each => each.line === piece.line);
        if (before.at[was] !== after.at[i] || before.state[was] !== after.state[i]) {
          return SURROUNDING_TIMING_CHANGED;
        }
      }
    }
    return undefined;
  }

  /**
   * The text changes of the edit. Removed and changed lines change in place.
   * Each added line goes in after the line before it.
   */
  changes(): {
    from: number;
    to: number;
    insert: string;
  }[] {
    return runTextChanges(this);
  }
}
