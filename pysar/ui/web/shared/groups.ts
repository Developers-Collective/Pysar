// The Groups view's data (src/views/GroupsView.tsx, pysar/ui/views/groups_view.py).
//
// A group is a set of files the game loads together. What it stores differs by platform:
// - Wii: the files, each with the waves it plays from
// - 3DS, Wii U: the files plus the items they came from (loads), with flags for what of each
// - DS: no files, only the items to load from the archive with flags

export interface GroupRow {
  /** The game refers to the group by this index */
  index: number;
  name: string | null;
  /** name, or "Group 3" for an unnamed one */
  label: string;
  /** Files the game loads for it. On the DS, those of the items it loads. */
  fileCount: number;
  /** Total bytes, including the waves stored with Wii files */
  size: number;
  /** Sounds whose files it stores, or on the DS the sounds it loads */
  soundCount: number;
  /** An original game group. Safe mode locks its name, files and loads. */
  protected: boolean;
}

export interface GroupList {
  /** "DS", "Wii", "3DS" or "Wii U" */
  platform: string;
  /** ArchiveDocument.editRevision at the time of the list */
  editRevision: number;
  /** Whether the platform's groups store files, loads or both (3DS, Wii U) */
  stores: { files: boolean; loads: boolean };
  groups: GroupRow[];
}

/** File kind by signature */
export type GroupFileKind = "sequence" | "sequenceArchive" | "bank" | "waveArchive" | "waveSoundData" | "streamPrefetch"
  | "stream" | "group" | "waves" | "other";

export interface GroupFileRow {
  /** Index among the group's entries, for removeFile. null on the DS, where files come via loads. */
  entry: number | null;
  /** File id in the archive, or a wave archive's index among wave archives */
  id: number | null;
  kind: GroupFileKind;
  /** The bank, set or wave archive name, or the sounds that play it ("SE_JUMP and 3 more") */
  name: string;
  /** Bytes, including its waves on the Wii */
  size: number;
  /** Wii only: bytes of the waves stored with it. null for none. */
  waves: number | null;
  /** The group stores its own copy of the data */
  copy: boolean;
  /** The loaded item that needs it, like "SEQ_SE_MESSAGE" (3DS, Wii U, DS). null for none. */
  neededBy: string | null;
}

export type GroupLoadKind = "sequence" | "waveSound" | "stream" | "soundSet" | "bank" | "waveArchive" | "none";

/** An item a group loads. From the group file's load flags (3DS, Wii U) or the DS group entries. */
export interface GroupLoadRow {
  /** Index among the group's loads, for removeLoad */
  entry: number;
  kind: GroupLoadKind;
  name: string;
  /** What parts load, in words: "Everything", "Sequence archive", "Bank and its wave archives" and so on */
  parts: string;
  /** The sound, for linking to the list. null for non-sound kinds. */
  soundId: number | null;
}

export interface GroupSound { soundId: number; name: string; type: string }

/** DS only: memory the group's loaded files take, headers included, as saving stores them.

    Games size their memory for the shipped archive. A group that grew since opening may not load in game. */
export interface GroupMemory {
  /** Bytes now. null if it can't be worked out (see error). */
  size: number | null;
  /** Bytes at open time. null for a group added since. */
  loaded: number | null;
  grew: boolean;
  /** Like for an archive that can't be saved as it is */
  error: string | null;
}

export interface GroupDetails extends GroupRow {
  platform: string;
  editRevision: number;
  files: GroupFileRow[];
  /** null where the platform stores no loads (Wii) */
  loads: GroupLoadRow[] | null;
  /** 3DS, Wii U: the group only references its files. The game loads them from where the archive stores them. */
  linked: boolean;
  /** 3DS, Wii U: the separate group file next to the archive */
  externalPath: string | null;
  /** 3DS, Wii U: false when the archive lists the group without storing its file */
  stored: boolean;
  /** Sounds loading from it: the total and the first few */
  sounds: { count: number; first: GroupSound[] };
  /** DS only, null elsewhere */
  memory: GroupMemory | null;
  /** Edits the platform's groups allow */
  can: { rename: boolean; removeFiles: boolean; removeLoads: boolean; addSounds: boolean };
}

/** One undoable group edit.

    revision is the editRevision the page saw. The host refuses the edit if the archive changed
    since, because entry indices may have moved. */
export type GroupEdit = { revision: number } & (
  | { rename: string }
  /** Removes a file (GroupFileRow.entry) and all its entries */
  | { removeFile: number }
  /** Removes a load (GroupLoadRow.entry) and the files only it needed */
  | { removeLoad: number }
  /** Adds what a sound needs: its files or a load of it, whichever the platform's groups
      store. On the DS that's a load of its sequence archive. */
  | { addSound: number }
);

export type GroupEditResult = { error: string } | {
  changed: boolean;
  dirty: boolean;
  editRevision: number;
  details: GroupDetails;
  /** Why nothing changed, like a group that already has what the sound needs */
  message?: string;
};
