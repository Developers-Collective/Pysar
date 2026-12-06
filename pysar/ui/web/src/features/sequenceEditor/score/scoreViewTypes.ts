// Types and hit-test constants for the sequence score view. Each track renders
// as a piano-roll canvas synced to its MML lines.

import type { EditorView } from "@codemirror/view";
import { type ReactNode } from "react";
import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import type { SoundPlayer } from "../../player/SoundPlayer";
import type { NoteEditing } from "./editing/noteEditingTypes";
import { type Grid } from "./editing/noteOverlay";
import { type ScoreModel } from "./scoreModel";

/**
 * The score's saved view state.
 *
 * expanded holds the numbers of the open tracks. It stays null until the user
 * opens or closes a lane. Until then, a score with at most FEW_TRACKS tracks
 * opens every lane. pps is the zoom in pixels per second, or null to fit the
 * whole score.
 */
export interface ScorePrefs {
  expanded: number[] | null;
  pps: number | null;
  scroll: number;
  follow: boolean;
  audition: boolean;
  grid?: Grid;
}

export const defaultScorePrefs = (): ScorePrefs => ({
  expanded: null,
  pps: null,
  scroll: 0,
  follow: true,
  audition: true,
});

export const FEW_TRACKS = 3;

export type ScoreStatus = "loading" | "ready" | "updating" | "stale" | "error" | "missing";

/**
 * The props of ScoreView: the score and the editor's handlers for selecting,
 * playing and editing its notes.
 */
export interface ScoreViewProps {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  model: ScoreModel | null;
  status: ScoreStatus;

  /** Why the score is stale or missing. */
  message: string;
  prefs: ScorePrefs;
  selected: ReadonlySet<number>;

  /** The notes that the code cursor's line plays, as indices into the score. */
  cursorNotes: ReadonlySet<number>;

  /** The notes of lines that changed since the draft was last applied. */
  changedNotes: ReadonlySet<number>;

  /**
   * Notes to flash briefly, like those that applying the draft just wrote. at
   * is when the flash starts, in performance.now() ms.
   */
  pulse: { notes: ReadonlySet<number>; at: number } | null;

  /**
   * A counter that goes up when the user moves the code cursor. Each new value
   * scrolls the notes of the cursor's line into view.
   */
  reveal: number;
  canPlay: boolean;
  dirty: boolean;
  label: string;
  onSelect(notes: number[], mode: "replace" | "toggle" | "add"): void;

  /**
   * Show a line in the code. line counts in the text that the score was built
   * from, like a note's line.
   */
  onReveal(line: number): void;

  /**
   * Map a line of the text that the score was built from to its line in the
   * current code. Edits since then can move lines.
   */
  toLine(line: number): number;
  onPlay(at: number, tracks?: number[]): void;
  onPlayOriginal(): void;
  onAudition(track: number, key: number, velocity: number, seconds: number): void;
  onProblems(): void;

  /** Request the score again after a failure. */
  onRetry(): void;

  /** Editor tools at the start of the bar, before selection information. */
  tools?: ReactNode;

  /** Layout switch at the end of the bar. */
  layout?: ReactNode;

  /**
   * The track the code follows, picked in its lane's header. Only the
   * sequence editor passes these. Without onFollowTrack, lanes leave out
   * their follow button.
   */
  followTrack?: number | null;
  onFollowTrack?(track: number | null): void;

  /**
   * An editor notice under the bar, like the one shown when the archive
   * changed. The banner takes its room from the lanes. Nothing else moves.
   */
  banner?: ReactNode;

  /**
   * The editor's Follow switch. It covers both the score and the code.
   * Without follow, the score keeps a Follow switch of its own.
   */
  follow?: boolean;
  onFollow?(on: boolean): void;

  /** The code editor that event lane edits dispatch to. */
  editor?: () => EditorView | null;

  /** Note editing for open lanes. */
  editing?: NoteEditing;

  /**
   * Show where a track starts in the code and pick the track's notes. The code
   * button in a lane header calls this.
   */
  onTrackCode?(track: number): void;
}

/** Playback facts that need a React render rather than a canvas update. */
export interface Coarse {
  /** Whether the player holds this score's sound. */
  current: boolean;
  status: string;

  /** The heard tracks, or null when every track is heard. */
  tracks: number[] | null;

  /** The tracks that the player can mute and solo, once it knows them. */
  options: number[] | null;
  looping: boolean;

  /** Whether the player plays the draft rather than the archive's version. */
  draft: boolean;
}

export const NOTE_HIT = 4;

// Notes starting within this many pixels count as one chord in the hover hint.
export const CHORD_PX = 2;

export const MOST_KEYS = 8;

export const reducedMotion = (): boolean =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
