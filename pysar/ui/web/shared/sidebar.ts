import type { MissingFileKind } from "./playback";

/** An undoable edit, like "Paste 3 sounds". */
export interface HistoryStep {
  /**
   * History position after this edit. The first edit is 1, and 0 is before
   * any.
   */
  index: number;
  description: string;

  /**
   * The settings the edit set, with their values before and after. Values the
   * page can't show are left out.
   */
  settings: SettingChange[];
}

/**
 * A sound changed or added since the last save. Matches the sound list's
 * Edited icon.
 */
export interface ChangedSound {
  soundId: number;
  name: string;

  /** "SEQ", "WAVE" or "STRM". */
  soundType: string;
  added: boolean;
}

/**
 * An archive's edits, oldest first. Applied edits come first, then undone ones
 * that redo can reapply.
 */
export interface EditHistory {
  steps: HistoryStep[];

  /** How many are applied. steps[current - 1] is the last applied edit. */
  current: number;

  /**
   * The history position matching the file on disk. This is 0 before any edit
   * since opening. Null means that state is no longer reachable, such as after
   * undoing past it and making a new edit.
   */
  saved: number | null;

  /** Older edits were dropped. The history keeps the last thousand. */
  trimmed: boolean;

  /** The editRevision of this list, for jumpToHistory. */
  revision: number;

  /** Whether the archive has unsaved edits. */
  dirty: boolean;

  /**
   * Sounds changed since saving, limited to the first few hundred by ID. The
   * complete flag becomes true after every sound has been checked. Progress
   * arrives through desktop.onSoundRowsChanged.
   */
  changed: ChangedSounds;
}

/** A saved version of an archive's file. */
export interface ArchiveVersion {
  id: string;
  name: string | null;

  /** Whether this version came from opening the file or a later save. */
  kind: "opened" | "saved";

  /** Creation time in seconds since the Unix epoch. */
  created: number;
  size: number;

  /** Path the archive was opened from or saved to. */
  path: string;

  /** Previous version ID, or null for the original. */
  parent: string | null;

  /** Branch the version was saved on. */
  branch: string;
}

/**
 * A branch of saved versions. Saving appends a version to the current branch.
 */
export interface Branch {
  name: string;

  /** ID of the newest version on this branch. */
  head: string;

  /** ID of the version where this branch began. */
  start: string;
}

/** Saved version branches in creation order and the current branch name. */
export interface Branches {
  current: string;

  /** Branches in creation order, with main first. */
  branches: Branch[];
}

/** Unsaved work left by a run that ended unexpectedly. */
export interface Recovery {
  id: string;
  path: string;

  /** File name without its folder. */
  name: string;

  /** Creation time in seconds since the Unix epoch. */
  created: number;
}

/** A change from the previous saved version. */
export interface VersionChange {
  change: "added" | "removed" | "changed" | "data";

  /** The archive list, like "sounds", or "limits" for player limits. */
  list: string | null;

  /** The item's class, like "WaveSound". null for file data and limits. */
  type: string | null;

  /** Name in the earlier version. */
  name: string | null;

  /** New name of a renamed item. */
  to: string | null;

  /** Changed setting names, like "volume". */
  settings: string[];

  /**
   * The changed settings' values. Nested settings appear individually, such as
   * "sound_3d.decay_ratio". Values the page cannot display are omitted, such
   * as files.
   */
  values: SettingChange[];
}

export type ShownValue = string | number | boolean | null | ShownValue[];

/** A displayed setting's values before and after an edit. */
export interface SettingChange {
  setting: string;
  before: ShownValue;
  after: ShownValue;
}

/** A saved version that changed a sound. */
export interface SoundVersion {
  version: string;
  versionName: string | null;

  /** Creation time in seconds since the Unix epoch. */
  created: number;
  change: VersionChange;
}

/** A patch operation and whether it can be applied. */
export interface PatchOutcome {
  action: "add" | "set" | "data" | "remove" | "rename";

  /** The archive list, like "sounds". */
  kind: string;
  name: string | null;

  /** New name for a rename operation. */
  to: string | null;
  settings: string[];

  /** Why it doesn't apply. null if it does. */
  skip: "missing" | "other kind" | "needs" | "other data" | "taken" | "in use" | "failed" | null;

  /** Missing item's name for "needs", or error text for "failed". */
  detail: string | null;

  /** Properties that could not be preserved when adding a sound. */
  notes: string[];
}

/** A checked patch and the outcome expected for each operation. */
export interface PatchPreview {
  name: string;

  /** Platform the patch was made on. */
  platform: string;
  outcomes: PatchOutcome[];
}

/** A change the patch format cannot carry. */
export interface PatchLeftOut {
  kind: string;
  name: string | null;
  reason: "game data" | "kind" | "other file" | "group" | "added" | "unnamed";
}

/** The written patch path and changes the patch format cannot carry. */
export interface PatchExport {
  path: string;
  operations: number;
  leftOut: PatchLeftOut[];
}

/** The updated history, or why the jump failed. */
export type HistoryJump = { history: EditHistory; error?: undefined } | { error: string; history?: undefined };

/**
 * Problem kinds, in the order the view shows them.
 *
 * - unsaveable: validation errors that block saving or break the game
 * - memory: a DS file or group that takes more game memory than before
 * - missingFile: a stream file or other external file missing from its stored
 *   path. The user can locate the missing file.
 * - unreadable: sound data that's missing or can't be read for another reason
 * - empty: a sound that plays nothing. Games keep many of these on purpose.
 */
export type ProblemKind = "unsaveable" | "memory" | "missingFile" | "unreadable" | "empty";
export type ProblemSeverity = "error" | "warning" | "info";

/** A problem found in an archive, optionally linked to a sound. */
export interface ArchiveProblem {
  kind: ProblemKind;
  severity: ProblemSeverity;
  message: string;

  /** The affected sound in the archive's current state, if any. */
  soundId?: number;
  soundName?: string;
  soundType?: string;

  /**
   * The missing file's stored path when kind is missingFile. Stream-file
   * problems identify their sound. Other missing-file problems stand on their
   * own.
   */
  path?: string;
  fileKind?: MissingFileKind;
}

/**
 * Archive problems found so far.
 *
 * The complete flag becomes true after every sound and the archive itself have
 * been checked. Updates arrive through desktop.onProblemsChanged and
 * desktop.onSoundRowsChanged.
 */
export interface ArchiveProblems {
  problems: ArchiveProblem[];
  complete: boolean;

  /** The editRevision at which these problems were found. */
  revision: number;
}

/** Sounds known to have changed, with progress toward checking every sound. */
export interface ChangedSounds {
  sounds: ChangedSound[];
  total: number;
  complete: boolean;
}
