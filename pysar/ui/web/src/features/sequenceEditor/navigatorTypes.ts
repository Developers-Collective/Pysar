// Types of the sequence editor's label outline, the navigator. The editor puts
// the navigator in the left sidebar with SidebarTakeover.
//
// On top sit the "Starts at" picker and the label that the editor plays from.
// That label shows only when it differs from the start label. Below are a
// filter and a virtualized outline of the labels. navigatorModel groups the
// labels by the track that plays them and folds the groups. While the filter
// has text, the outline is a flat list of the matches. The row with the
// cursor's label is marked, and rows whose code is sounding light up during
// playback. The first Esc clears the filter. The next Esc returns focus to
// the code.

import { createContext, type ReactNode } from "react";
import type { SequenceFlowLabel } from "../../../shared/sequences";
import type { SoundPlayer } from "../player/SoundPlayer";
import { type LabelKind, type TrackGroup } from "./navigatorModel";
import { type ScoreModel } from "./score/scoreModel";

export type NavLabel = SequenceFlowLabel & { line: number };

/**
 * A track and the line that the navigator goes to for it: the line of the
 * track's start label, or of its first note when no label starts the track.
 * label is null in that case.
 */
export interface NavTrack {
  track: number;
  instrument: string | null;
  label: NavLabel | null;
  line: number | null;
}

/** Call sites that jump to or call a sequence label. */
export interface NavCallers {
  count: number;
  from: { line: number; label: NavLabel | null }[];
}

/** A sound that starts from a label in this sequence file. */
export interface NavSound {
  soundId: number;
  name: string;
  label: string | null;
}

/** What the navigator lists, and the editor actions that its rows run. */
export interface SequenceNavigatorProps {
  soundName: string;

  /** The player. While it plays, rows whose code is sounding light up. */
  player: SoundPlayer;
  documentId: string;
  soundId: number;

  /** Every label of the text, with its current line. */
  labels: NavLabel[];

  /**
   * focusSymbol is the label that the editor shows and plays from ("This
   * sequence"). entryLabel is the label that the sound starts at.
   */
  focusSymbol: string;
  entryLabel: string;

  /** The cursor's line. Its label's row is marked. */
  cursorLine: number;

  /**
   * Whether the editor shows the entire file instead of one sequence. The
   * scope buttons in the editor's header switch this.
   */
  entireFile: boolean;

  /** The tracks that play each label, keyed by the label's symbol. */
  labelTracks: ReadonlyMap<string, readonly number[]>;
  callers: ReadonlyMap<string, NavCallers>;

  /**
   * The other sounds of the sequence file. A label's hint names the sounds
   * that start at the label.
   */
  otherSounds: NavSound[];
  score?: ScoreModel | null;

  /** Turn a line number of the score into the same line of the current text. */
  toLine(line: number): number;

  /**
   * The Starts at picker. The editor renders the picker because the editor
   * owns the picker's messages and its flash.
   */
  startsAt: ReactNode;

  /** Track reservation summary below the Starts at picker. */
  reserved: ReactNode;

  /**
   * Show a label's line near the top of the code. Pass focus to move keyboard
   * focus into the code as well.
   */
  onLabel(label: NavLabel, focus: boolean): void;

  /** Show the line whose number was typed into the filter. */
  onLine(line: number, focus: boolean): void;

  /** Make the editor play from the sound's start label again. */
  onRestart(): void;

  /** Returns focus to the code, like Esc in an empty filter. */
  onLeave(): void;
}

/**
 * A row of the navigator's list: a label, a line number, a caption or the
 * header of a track group.
 */
export type Row =
  /**
   * A label's row. start is true when this sound starts at the label. starts
   * names the other sounds that start there. match is the sound name that the
   * filter matched, if any. grouped is true inside a track group. The name
   * there drops the prefix that all labels share.
   */
  | {
      type: "label";
      key: string;
      label: NavLabel;
      kind: LabelKind;
      start: boolean;
      starts: string[];
      match: string | null;
      grouped: boolean;
    }

  /** A line number typed into the filter. */
  | {
      type: "line";
      key: string;
      line: number;
    }

  /** The caption over the start labels or over the track groups. */
  | {
      type: "caption";
      key: string;
      caption: "start" | "tracks";
    }

  /**
   * A track group's header. count is the number of labels in the group.
   * lead is the label its track starts at, null for an empty group.
   */
  | {
      type: "group";
      key: string;
      group: TrackGroup;
      count: number;
      open: boolean;
      lead: NavLabel | null;
    };

/** The height of a list row in px. The virtualized list places rows by it. */
export const ROW = 26;

/**
 * The navigator's sound names by label, for the Starts at picker. The editor
 * renders the picker, so the picker can't get these names as props from the
 * navigator.
 */
export const StartContext = createContext<{ soundsAt: ReadonlyMap<string, string[]>; soundName: string } | null>(null);
