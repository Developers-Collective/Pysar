// Host calls behind the sound list's actions. Each edit returns an UndoPoint,
// and the toast's Undo moves the History back to that point.

import type { SoundRow } from "../../../shared/archives";
import type { UndoPoint } from "../../../shared/listEdits";
import { host } from "../../core/hostBridge";

/** Sound identity used by actions and their results. */
export interface SoundRef {
  soundId: number;
  name: string;

  /** Sound kind: "SEQ", "WAVE" or "STRM". */
  type: string;
}

/** The right-click menu's state for the selected sounds. */
export interface SoundMenuState {
  count: number;

  /** Whether the first selected sound was added in Pysar. */
  added: boolean;

  /**
   * The types the first sound can become in place, like ["WAVE", "STRM"].
   * Empty where the archive can't change a sound's type.
   */
  kinds: string[];
}

/** The types a sound can become in place. */
export interface KindChoices {
  /** Like ["WAVE", "STRM"]. Empty where the archive can't change a type. */
  kinds: readonly string[];
}

interface RenamePreview {
  name: string;
  from: number;
  to: number;
}

/** The sounds a delete affects and what still uses them. */
export interface DeletePlan {
  count: number;
  first: SoundRef;

  /** Number of subsequent sounds assigned new IDs by the deletion. */
  renumbered: number;

  /** Number of deleted sounds originally belonging to the game. */
  game: number;

  /** Number of renumbered sounds originally belonging to the game. */
  movedGame: number;

  /** Preview of renumbered sounds with their old and new IDs. */
  preview: RenamePreview[];

  /**
   * What nothing uses after the delete, like "File strm/x.brstm". The host
   * lists these only when one sound is deleted.
   */
  unused: string[];

  /**
   * One sentence that says what still uses a sound, or null when nothing
   * does. Deleting is refused while something uses a sound.
   */
  inUse: string | null;

  /**
   * Why the sounds can't be silenced instead. null when they can, and also
   * for a selection too large to try.
   */
  silence: string | null;
}

/** References that explain where a sound is used. */
export interface SoundUsages {
  soundId: number;
  name: string;
  groups: string[];
  soundSets: string[];

  /** Other sounds sharing the same stream file, wave entry or sequence code. */
  sharing: SoundRef[];

  /**
   * The path of the file that the sound plays, like "strm/x.brstm". null when
   * the file is stored inside the archive.
   */
  file: string | null;

  /** How many other sounds use the same file. The sounds in sharing count. */
  fileSounds: number;

  /** Played content: "stream file", "wave" or "sequence". */
  plays: string;
}

type Failed = { error: string };

/** The host's answer to a rename: the name it accepted, or an error. */
export type Renamed =
  | {
      soundId: number;
      name: string;
      undo: UndoPoint;
      error?: undefined;
    }
  | Failed;

/** The result needed to reveal and undo a deletion. */
export type Deleted =
  | {
      deleted: SoundRef[];
      undo: UndoPoint;
      error?: undefined;
    }
  | Failed;

/** The result of replacing selected sounds with silence. */
export type Silenced =
  | {
      silenced: SoundRef[];
      undo: UndoPoint;
      error?: undefined;
    }
  | Failed;

/** The added sounds returned by a duplication edit. */
export type Duplicated =
  | {
      added: SoundRef[];
      undo: UndoPoint;
      error?: undefined;
    }
  | Failed;

export const soundMenuState = (id: string, soundIds: number[]) => host<SoundMenuState>("getSoundMenu", id, soundIds);
export const checkSoundName = (id: string, soundId: number, name: string) =>
  host<{ error: string | null }>("checkSoundName", id, soundId, name);
export const renameSound = (id: string, soundId: number, name: string) =>
  host<Renamed>("renameSound", id, soundId, name);
export const deletePlan = (id: string, soundIds: number[]) => host<DeletePlan>("getDeletePlan", id, soundIds);
export const deleteSounds = (id: string, soundIds: number[]) => host<Deleted>("deleteSounds", id, soundIds);
export const silenceSounds = (id: string, soundIds: number[]) => host<Silenced>("silenceSounds", id, soundIds);
export const duplicateSounds = (id: string, soundIds: number[]) => host<Duplicated>("duplicateSounds", id, soundIds);
export const soundUsages = (id: string, soundId: number) => host<SoundUsages>("getSoundUsages", id, soundId);

/** Ask what a sound can become in place. */
export const soundKinds = (id: string, soundId: number) => host<KindChoices>("getSoundKinds", id, soundId);

/**
 * Start changing a sound's type as a job of its archive. The job's toast
 * says how it ended and offers Undo.
 */
export const startKindChange = (id: string, soundId: number, kind: string) =>
  host<{ jobId: string } | { error: string; details?: string }>("startKindChange", id, soundId, kind);

/** Check whether the sound was added in Pysar. */
export const isAdded = (row: SoundRow): boolean => row.added === true;
