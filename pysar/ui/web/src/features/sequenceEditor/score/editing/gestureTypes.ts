// Pointer and keyboard note editing in open piano-roll lanes.
//
// Drag vertically to change pitch, horizontally to move in time, or by the
// trailing edge to resize. Alt-drag or the velocity strip edits velocity, and
// Cmd/Ctrl-click or double-click inserts notes. Arrow keys nudge pitch (Shift
// for octaves) and timing, Delete removes notes, and Cmd/Ctrl+D duplicates.

import { type Row } from "../drawingModel";
import { type ScoreModel } from "../scoreModel";
import type { Edit, NoteEditing } from "./noteEditingTypes";
import { type NoteOverlay } from "./noteOverlay";

/** Score geometry and edit callbacks used during a note gesture. */
export interface GestureContext {
  /** The drawn model, including overlay notes. */
  model: ScoreModel;
  editing: NoteEditing;
  rows: Row[];
  zoom: number;

  /** Grid step in ticks. 1 means no grid. */
  step: number;
  selected: ReadonlySet<number>;
  rowAt(clientY: number): { row: Row; y: number } | null;

  /** Seconds at a client x in the lanes. */
  timeAt(clientX: number): number;
  hit(clientX: number, clientY: number): number | null;
  select(notes: number[], mode: "replace" | "toggle" | "add"): void;
  audition(track: number, key: number, velocity: number, seconds: number): void;
  auditioning: boolean;

  /** Show the drag's preview. The gesture passes null when the drag ends. */
  preview(overlay: NoteOverlay | null): void;
  hint(text: string | null, clientX?: number, clientY?: number): void;
  reveal(index: number): void;
  reducedMotion: boolean;
}

export type Kind = "move" | "length" | "velocity" | "draw";

/** The starting note and pending edit of one pointer gesture. */
export interface Gesture {
  kind: Kind;
  index: number | null;
  row: Row;
  targets: number[];

  /** Where the gesture started, in client px. rowY is y from the row's top. */
  x: number;
  y: number;
  rowY: number;
  moved: boolean;
  picked: boolean;
  shift: boolean;

  /** The grabbed or drawn note's tick, key, length and velocity. */
  tick: number;
  key: number;
  length: number;
  velocity: number;

  /** The drag started in the velocity strip. */
  strip: boolean;

  /**
   * edit is the edit that the drag asks for. done is the last edit that the
   * plan accepted, and release commits it. reason says why the notes can't
   * move in time, or is null.
   */
  edit: Edit | null;
  done: Edit | null;
  reason: string | null;

  /** The targets' lengths and velocities when the drag started, by index. */
  lengths: Map<number, number>;
  velocities: Map<number, number>;
  semitones: number;
  delta: number;
}
