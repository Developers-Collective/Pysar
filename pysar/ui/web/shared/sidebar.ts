// The sidebar's History and Problems data (pysar/ui/archives/edit_history.py, problems.py).

/** An undoable edit, like "Paste 3 sounds" */
export interface HistoryStep {
  /** History position after this edit. The first edit is 1, and 0 is before any. */
  index: number;
  description: string;
  /** The settings the edit set, with their values before and after. Values the page can't show are left out. */
  settings: SettingChange[];
}

/** A sound changed or added since the last save. Matches the sound list's Edited icon. */
export interface ChangedSound {
  soundId: number;
  name: string;
  /** "SEQ", "WAVE" or "STRM" */
  soundType: string;
  added: boolean;
}

/** An archive's edits, oldest first. Applied edits come first, then undone ones that redo can reapply. */
export interface EditHistory {
  steps: HistoryStep[];
  /** How many are applied. steps[current - 1] is the last applied edit. */
  current: number;
  /** The position matching the file on disk, 0 if no edit since opening. null once it's out
      of reach, like after undoing past it and making a new edit. */
  saved: number | null;
  /** Older edits were dropped. The history keeps the last thousand. */
  trimmed: boolean;
  /** The editRevision of this list, for jumpToHistory */
  revision: number;
  /** Edits that aren't saved */
  dirty: boolean;
  /** Sounds changed since the save: the first few hundred by id, as far as the host knows.
      complete once all are worked out. Progress comes via desktop.onSoundRowsChanged. */
  changed: { sounds: ChangedSound[]; total: number; complete: boolean };
}

/** A saved version of an archive's file (pysar/ui/archives/versions.py) */
export interface ArchiveVersion {
  id: string;
  name: string | null;
  /** "opened" for the file as Pysar first opened it, "saved" for each save after */
  kind: "opened" | "saved";
  /** Seconds since the epoch */
  created: number;
  size: number;
  /** The file it was opened from or saved to */
  path: string;
  /** The version it was saved on top of, null for the original */
  parent: string | null;
  /** The branch it was saved on */
  branch: string;
}

/** A line of versions. Saving adds to the current one. */
export interface Branch {
  name: string;
  /** Its newest version */
  head: string;
  /** The version it was made at */
  start: string;
}

export interface Branches {
  current: string;
  /** In the order they were made, main first */
  branches: Branch[];
}

/** Unsaved work left by a run that ended unexpectedly */
export interface Recovery {
  id: string;
  path: string;
  /** The file's name */
  name: string;
  /** Seconds since the epoch */
  created: number;
}

/** What a version changed compared with the one before it (pysar/ui/archives/patches.py) */
export interface VersionChange {
  change: "added" | "removed" | "changed" | "data";
  /** The archive list, like "sounds", or "limits" for the player limits */
  list: string | null;
  /** The item's class, like "WaveSound". null for file data and limits. */
  type: string | null;
  /** The name in the earlier version */
  name: string | null;
  /** The new name of a renamed item */
  to: string | null;
  /** The changed settings, like "volume" */
  settings: string[];
  /** The changed settings' values. Settings of a group, like "sound_3d.decay_ratio", are listed one by one.
      Settings the page can't show, like a file, are left out. */
  values: SettingChange[];
}

export type ShownValue = string | number | boolean | null | ShownValue[];

export interface SettingChange {
  setting: string;
  before: ShownValue;
  after: ShownValue;
}

/** A saved version that changed a sound (desktop.getSoundVersions) */
export interface SoundVersion {
  version: string;
  versionName: string | null;
  /** Seconds since the epoch */
  created: number;
  change: VersionChange;
}

/** An operation of a patch and whether it applies (pysar_core.patches) */
export interface PatchOutcome {
  action: "add" | "set" | "data" | "remove" | "rename";
  /** The archive list, like "sounds" */
  kind: string;
  name: string | null;
  /** The new name of a rename */
  to: string | null;
  settings: string[];
  /** Why it doesn't apply. null if it does. */
  skip: "missing" | "other kind" | "needs" | "other data" | "taken" | "in use" | "failed" | null;
  /** The missing item's name for "needs", the error for "failed" */
  detail: string | null;
  /** What pasting an added sound couldn't keep */
  notes: string[];
}

export interface PatchPreview {
  name: string;
  /** The platform the patch was made on */
  platform: string;
  outcomes: PatchOutcome[];
}

/** A change a patch can't carry */
export interface PatchLeftOut {
  kind: string;
  name: string | null;
  reason: "game data" | "kind" | "other file" | "group" | "added" | "unnamed";
}

export interface PatchExport {
  path: string;
  operations: number;
  leftOut: PatchLeftOut[];
}

/** The updated history, or why the jump failed */
export type HistoryJump = { history: EditHistory; error?: undefined } | { error: string; history?: undefined };

/** Problem kinds, in the order the view shows them.

    - unsaveable: pysar_core validation errors that block saving or break the game
    - memory: a DS file or group that takes more game memory than before
    - missingStream: a stream file not where the archive says. The user can locate it.
    - unreadable: sound data that's missing or can't be read for another reason
    - empty: a sound that plays nothing. Games keep many of these on purpose. */
export type ProblemKind = "unsaveable" | "memory" | "missingStream" | "unreadable" | "empty";
export type ProblemSeverity = "error" | "warning" | "info";

export interface ArchiveProblem {
  kind: ProblemKind;
  severity: ProblemSeverity;
  message: string;
  /** The sound it concerns, if any, in the archive's current state */
  soundId?: number;
  soundName?: string;
  soundType?: string;
  /** missingStream only: where the archive says the file is */
  path?: string;
}

/** desktop.getProblems' result so far.

    complete once every sound is worked out and the archive checked. Updates arrive via
    desktop.onProblemsChanged and onSoundRowsChanged. */
export interface ArchiveProblems {
  problems: ArchiveProblem[];
  complete: boolean;
  /** The editRevision these were found at */
  revision: number;
}
