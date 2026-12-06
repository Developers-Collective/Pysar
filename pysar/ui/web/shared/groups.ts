import type { ListPermissions, UndoPoint } from "./listEdits";

/** A group's file and sound counts for the Groups list. */
export interface GroupRow {
  /** Group index used by the game. */
  index: number;
  name: string | null;

  /** Stored name or a generated label such as "Group 3". */
  label: string;

  /** Files the game loads for it. On the DS, those of the items it loads. */
  fileCount: number;

  /**
   * Total bytes, including waves stored with Wii files. Waves that several
   * files share count once, as the group stores them once.
   */
  size: number;

  /** Count of sounds stored by this group, or loaded by it on the DS. */
  soundCount: number;
}

/** An archive's groups and the kinds of data their platform stores. */
export interface GroupList {
  /** Console name, such as "DS" or "Wii". */
  platform: string;

  /** ArchiveDocument.editRevision when the list was built. */
  editRevision: number;

  /** Whether the platform stores files, load entries or both. */
  stores: { files: boolean; loads: boolean };

  /** The list edits the archive takes: new, move, delete and rename. */
  can: ListPermissions;
  groups: GroupRow[];
}

/** File kind detected from its signature. */
export type GroupFileKind =
  | "sequence"
  | "sequenceArchive"
  | "bank"
  | "waveArchive"
  | "waveSoundData"
  | "streamPrefetch"
  | "stream"
  | "group"
  | "waves"
  | "other";

/** A file loaded by a group, including any waves stored with it. */
export interface GroupFileRow {
  /**
   * Index among the group's entries, for removeFiles. null on the DS, where
   * files come via loads.
   */
  entry: number | null;

  /** Archive file id or wave archive index, depending on kind. */
  id: number | null;
  kind: GroupFileKind;

  /**
   * The bank, set or wave archive's name. Otherwise the sounds that play the
   * file, such as "SE_JUMP and 3 more".
   */
  name: string;

  /** Size in bytes. On the Wii it includes the bytes in waves. */
  size: number;

  /**
   * Wii only: bytes of the waves stored with it. null for none, and for waves
   * that an earlier file of the group shares with it and counts already.
   */
  waves: number | null;

  /**
   * Wii only: the earlier file of the group that counts the waves this file
   * shares, like "BANK_SE_BASE". null when the file shares none.
   */
  sharesWaves: string | null;

  /** The group stores its own copy of the data. */
  copy: boolean;

  /**
   * The loaded item that needs it, like "SEQ_SE_MESSAGE" (3DS, Wii U, DS).
   * null for none.
   */
  neededBy: string | null;
}

export type GroupLoadKind = "sequence" | "waveSound" | "stream" | "soundSet" | "bank" | "waveArchive" | "none";

/**
 * An item a group loads. From the group file's load flags (3DS, Wii U) or the
 * DS group entries.
 */
export interface GroupLoadRow {
  /** Index in the group's load entries, accepted by removeLoads. */
  entry: number;
  kind: GroupLoadKind;
  name: string;

  /**
   * What parts load, in words: "Everything", "Sequence archive", "Bank and its
   * wave archives" and so on.
   */
  parts: string;

  /** The sound, for linking to the list. null for non-sound kinds. */
  soundId: number | null;
}

/** A sound whose files a group loads. */
export interface GroupSound {
  soundId: number;
  name: string;
  type: string;
}

/** A group's files and load flags with its allowed edits. */
export interface GroupDetails extends GroupRow {
  platform: string;
  editRevision: number;
  files: GroupFileRow[];

  /** Null on platforms without load entries, such as Wii. */
  loads: GroupLoadRow[] | null;

  /**
   * 3DS, Wii U: the group only references its files. The game loads them from
   * where the archive stores them.
   */
  linked: boolean;

  /** External group path on 3DS and Wii U, or null for embedded data. */
  externalPath: string | null;

  /**
   * 3DS, Wii U: false when the archive lists the group without storing its
   * file.
   */
  stored: boolean;

  /** Total sound count and a preview of the first sounds. */
  sounds: { count: number; first: GroupSound[] };

  /** Edits supported by the group format and current state. */
  can: GroupPermissions;
}

/**
 * One undoable group edit at the revision last seen by the page. The host
 * refuses if the archive changed since that revision because entry indices may
 * have moved.
 */
export type GroupEdit = { revision: number } & (
  | { rename: string }

  /** Remove the files with these GroupFileRow.entry indexes. */
  | { removeFiles: number[] }

  /** Remove these GroupLoadRow.entry indexes and the files only they needed. */
  | { removeLoads: number[] }

  /**
   * Add the files or the load entries of the sounds with these IDs, as the
   * platform supports. On the DS this adds a load of a sound's sequence
   * archive.
   */
  | { addSounds: number[] }
  | { addFiles: string[] }

  /** Move files or load entries to the group with the ID group. */
  | { moveFiles: { entries: number[]; group: number } }
  | { moveLoads: { entries: number[]; group: number } }

  /** The group's files in a new order: every file's old entry index, once. */
  | { orderFiles: number[] }
);

/** An internal archive file that the selected group does not yet store. */
export interface GroupFileChoice {
  key: string;

  /** Archive file id or wave archive index, depending on kind. */
  id: number;

  /**
   * The bank, set or wave archive's name, or the sounds that play the file.
   * "Unused file" for a file that no sound, bank or set refers to.
   */
  name: string;
  kind: GroupFileKind;
}

/** File choices and the archive revision their keys refer to. */
export interface GroupFileChoices {
  revision: number;
  files: GroupFileChoice[];
}

/** Updated group details after an edit, or the reason for refusal. */
export type GroupEditResult =
  | { error: string }
  | {
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      details: GroupDetails;
      undo: UndoPoint;

      /**
       * Why nothing changed, like a group that already holds what is needed.
       */
      message?: string;
    };

/** The group edits supported by the platform and its current state. */
export interface GroupPermissions {
  rename: boolean;
  removeFiles: boolean;
  removeLoads: boolean;
  addSounds: boolean;
}
