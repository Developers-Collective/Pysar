import { ChangeSet, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { ScoreModel } from "../scoreModel";
import { type DrawnNote, type NoteOverlay } from "./noteOverlay";
import { ScoreEditor } from "./scoreEdits";
import { type Outcome, type Plan } from "./scoreEditTypes";

interface NewScoreNote {
  track: number;
  tick: number;
  key: number;
  velocity: number;
  length: number;
}

// The types of note editing in the score. Note edits go through the code
// editor. An edit starts from the score, with each note mapped to its line in
// the current code. The edit ends as one transaction in the code editor. Undo
// and Apply then work as they do for typing. So do the checks and the draft's
// score. Until the new score arrives, the overlay shows the result. Further
// edits build on the overlay. The old score plus the edits equals the new
// score exactly, except for notes cut short when the voices run out. Picked
// notes stay picked in the new score. An edit that makes the MML invalid is
// undone.

/** A note edit request before it is translated into source changes. */
export type Edit =
  | {
      kind: "transpose";
      notes: number[];
      semitones: number;
    }
  | { kind: "velocity"; values: Map<number, number> }
  | { kind: "length"; values: Map<number, number> }
  | {
      kind: "move";
      notes: number[];
      delta: number;
      semitones: number;
    }
  | { kind: "remove"; notes: number[] }
  | {
      kind: "insert";
      notes: NewScoreNote[];
    }
  | {
      kind: "duplicate";
      notes: number[];
      shift: number;
    };

/** A note as the current code has it. */
export interface NoteInfo {
  /** Current line, 0 when unknown. */
  line: number;

  /** Written velocity and length. null when not plain numbers. */
  velocity: number | null;
  length: number | null;

  /** How often the line plays, and on which tracks. */
  plays: number;
  tracks: number[];
}

interface NoteEditLimits {
  time: true | string;
  length: true | string;
  remove: true | string;
}

/** Note editing for the open lanes of the score, as useNoteEditing makes it. */
export interface NoteEditing {
  /** Why notes can't be edited now. null when they can. */
  off: string | null;

  /** The edited notes, shown until the score of the edits arrives. */
  overlay: NoteOverlay | null;

  /** A short-lived message about the last edit. */
  notice: string | null;
  info(index: number): NoteInfo | null;

  /**
   * The velocity written in a note's line, for drawing. null when that
   * velocity isn't a plain number.
   */
  velocityOf(index: number): number | null;

  /**
   * Whether a note's time and length can change and whether the note can be
   * removed. Each is true or the reason why not.
   */
  can(index: number): NoteEditLimits;

  /** Plan an edit without applying it. */
  plan(edit: Edit): Outcome;

  /**
   * Apply an edit to the code. Returns null, or the reason the edit was
   * refused. settle names the dropped notes that get the settle ring.
   */
  apply(edit: Edit, settle?: ReadonlySet<number>): string | null;
  undo(): boolean;
  redo(): boolean;

  /**
   * Velocity for a new note: the last one used, else the track's typical
   * velocity.
   */
  velocityFor(track: number): number;

  /** The overlay a plan would produce, for previews. */
  preview(plan: Plan): NoteOverlay;

  /**
   * Plan how to insert a line into a track at a tick. The line is a note or a
   * command that takes no time. See ScoreEditor.placeLine.
   */
  placeLine(track: number, tick: number, line: string): Outcome;
}

/** The score and source access needed to apply note edits. */
export interface NoteEditingOptions {
  editor: () => EditorView | null;
  model: ScoreModel | null;

  /** The ScoreStatus. 'stale' means the MML has mistakes. */
  status: string;

  /**
   * The text that the score was built from, and the code changes made since
   * then. null while that text isn't known yet.
   */
  scoreText: () => { doc: Text; changes: ChangeSet } | null;
  dialect: string;
  selected: ReadonlySet<number>;
  select(notes: ReadonlySet<number>): void;
}

/** A checked score source and its mapping to the current editor text. */
export interface Context {
  doc: Text;
  editor: ScoreEditor;

  /** A note's current line, 0 when unknown. */
  lineOf(index: number): number;
  note(index: number): DrawnNote | null;

  /** Why notes can't move in time now, or null when they can. */
  timeless: string | null;
}
