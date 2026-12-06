/** Shared data that makes a discard affect additional sounds. */
export type SharedChange = "file" | "entry" | "settings";

/** Sound changes since the last save, or since opening if never saved. */
export interface SoundChanges {
  soundId: number;

  /**
   * Whether its settings, entry or file (audio, path, sequence) differ from
   * the saved archive.
   */
  changed: boolean;

  /**
   * Why changes can't be told, like when the edits since the save are gone.
   * Nothing is offered then.
   */
  unknown: string | null;

  /** Other sounds the discard also reverts. otherNames lists the first few. */
  others: number;
  otherNames: string[];

  /**
   * The link to the other affected sounds. The value "file" means a shared
   * file, such as a stream or DS sequence archive. The value "entry" means a
   * shared wave sound data entry. The value "settings" means the sounds'
   * settings revert together.
   */
  shared: SharedChange | null;

  /**
   * Later dependent edits that must also be reverted, such as another sound's
   * changes to the same file.
   */
  alsoUndoes: string[];

  /**
   * The archive's state at the time of asking. Pass editRevision to
   * discardSoundChanges.
   */
  dirty: boolean;
  editRevision: number;
}

/** desktop.discardSoundChanges result. A discard is one undoable edit. */
export type DiscardResult =
  | {
      discarded: boolean;

      /** Edit menu description, such as "Discard changes to SE_JUMP". */
      description?: string;
      dirty: boolean;
      editRevision: number;

      /** Remaining sound changes after discarding. */
      changes: SoundChanges;
    }
  | { error: string };
