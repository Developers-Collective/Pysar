import { type Code } from "./mmlLines";
import type { RunEdit } from "./RunEdit";

/** A played note with the source facts needed to edit it safely. */
export interface FactNote {
  track: number;
  tick: number;
  key: number;
  velocity: number;
  line: number;
}

/**
 * A mark that the score recorded on a track, like a label or a tempo change.
 * line is the line that set the mark.
 */
export interface FactMark {
  track: number;
  tick: number;
  line: number;
  kind: string;
}

/**
 * A score's notes and marks, each with its line in the text (0 when unknown).
 *
 * until is the tick that the pass ends at. Notes from there on aren't heard.
 * Without until, every note is heard.
 */
export interface ScoreFacts {
  notes: readonly FactNote[];
  marks: readonly FactMark[];
  truncated?: boolean;
  until?: number | null;
}

export type Refusal = { ok: false; reason: string };

/**
 * What happens to a line's notes: their new line (null when deleted), tick and
 * semitone shift, and the resulting written velocity and length.
 */
export interface LineOutcome {
  line: number;
  to: number | null;
  delta: number;
  semitones?: number;
  velocity?: number;
  length?: number;
}

/** A new note, one entry per time it plays. */
export interface AddedNote {
  track: number;
  tick: number;
  key: number;
  velocity: number;
  length: number | null;
  line: number;
}

/** Replace a source range using offsets in the document before the edit. */
export interface SourceChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * An edit that the plan accepted: its text changes, the new text and what
 * happens to the notes.
 */
export interface Plan {
  ok: true;
  changes: SourceChange[];
  text: string;

  /** Lines whose notes change, numbered in the old text. */
  lines: LineOutcome[];

  /** New notes at every play, numbered in the new text. */
  added: AddedNote[];
  summary: string;

  /**
   * The lines that placeLine() inserted and how often each line plays in the
   * pass. The lines are numbered in the new text.
   */
  placed?: { line: number; plays: number }[];
}

export type Outcome = Plan | Refusal;

/** Source bounds of code that executes without a control-flow boundary. */
export interface Run {
  first: number;
  last: number;
  cut: number | null;
}

/**
 * Where each piece of a run starts in ticks, and the notewait state there.
 * The timeline assumes one notewait state at the run's start. null means
 * unknown. end is where the run ends. last is the notewait state at that
 * point.
 */
export interface Timeline {
  at: (number | null)[];
  state: (boolean | null)[];
  end: number | null;
  last: boolean | null;
}

/** Whether a track's observed starts agree with a possible note-wait state. */
export interface Inference {
  entry: boolean | null;
  same: boolean;
  starts: number[];
  observed: boolean;
}

/** Inferred note-wait state and observed starts for one straight run. */
export interface RunFacts {
  run: Run;
  entry: boolean | null;
  same: boolean;
  tracks: Map<number, number[]>;
}

/** One source line retained or inserted while a straight run is edited. */
export interface Piece {
  line: number | null;
  text: string;
  code: Code;
  removed?: boolean;
  added?: boolean;
  edited?: boolean;

  /** Intended start offset of an added note. */
  intended?: number;

  /** An id that the edit gives an added piece to find its line afterwards. */
  tag?: number;
}

/** A played note located in the source before an edit. */
export interface NoteSource {
  line: number;
  track: number;
  tick: number;
}

/** A note to insert at a track tick with explicit pitch and duration. */
export interface NewScoreNote {
  track: number;
  tick: number;
  key: number;
  velocity: number;
  length: number;
}

/** A source piece retained while its note moves through a straight run. */
export interface MovingNote {
  line: number;
  edit: RunEdit;
  piece: Piece;
  at: number;
  text: string;
}
