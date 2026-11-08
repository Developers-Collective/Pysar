// Discard changes in the inspectors (src/sounds/DiscardChanges.tsx, pysar/ui/archives/changes.py).

/** What links a sound to another one that a discard also reverts */
export type SharedChange = "file" | "entry" | "settings";

/** A sound's changes since the last save, or since opening if never saved */
export interface SoundChanges {
  soundId: number;
  /** Whether its settings, entry or file (audio, path, sequence) differ from the saved archive */
  changed: boolean;
  /** Why changes can't be told, like when the edits since the save are gone. Nothing is offered then. */
  unknown: string | null;
  /** Other sounds the discard also reverts. otherNames lists the first few. */
  others: number;
  otherNames: string[];
  /** "file": they play the same file (a stream, a DS sequence archive). "entry": the same wave
      sound data entry. "settings": their settings revert with it. */
  shared: SharedChange | null;
  /** Later edits that build on what reverts and so revert too, like a change to the same file through another sound */
  alsoUndoes: string[];
  /** The archive's state at the time of asking. Pass editRevision to discardSoundChanges. */
  dirty: boolean;
  editRevision: number;
}

/** desktop.discardSoundChanges' result. A discard is one undoable edit. */
export type DiscardResult = {
  discarded: boolean;
  /** The Edit menu's name for it, like "Discard changes to SE_JUMP" */
  description?: string;
  dirty: boolean;
  editRevision: number;
  /** The sound's changes after the discard */
  changes: SoundChanges;
} | { error: string };
