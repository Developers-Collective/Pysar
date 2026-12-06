/** The list edits an archive takes. A read-only archive takes none. */
export interface ListPermissions {
  add: boolean;
  move: boolean;
  remove: boolean;
  rename: boolean;
}

/**
 * The point in the archive's history that Undo goes back to, or null when
 * the edit left none.
 */
export type UndoPoint = { position: number; revision: number } | null;

/** A list edit that the host made. */
export interface ListEdited {
  changed: boolean;
  dirty: boolean;
  editRevision: number;

  /** The item's ID after the edit, or null for a deleted item. */
  index: number | null;

  /** The item's name, or what Pysar calls an item without one. */
  label: string;

  /** How many items of the list got a new ID, the edited one included. */
  renumbered: number;
  undo: UndoPoint;
}

/** A list edit that the host refused, with the reason. */
export interface ListEditRefused {
  error: string;
  details?: string;

  /**
   * How many items still use the one to delete, like the sounds of a player.
   * The delete then needs another item to take them over.
   */
  inUse?: number;
}

/** The host's answer to a list edit. */
export type ListEditResult = ListEdited | ListEditRefused;
