export type {
  StreamDetails,
  StreamEditResult,
  StreamEntryPatch,
  WaveDetails,
  WaveEditResult,
  WaveEntryPatch,
} from "./details";

import type { MissingFileKind } from "./playback";

import type { RepairTarget } from "./repairs";
import type { TabHandoff } from "./tabs";

/** Format version and item counts shown for an open archive. */
export interface ArchiveSummary {
  version: string;
  sound_count: number;
  seq_count: number;
  wave_count: number;
  stream_count: number;
  bank_count: number;
  player_count: number;
  group_count: number;
  embedded_file_count: number;
}

/** An open archive and the state its tab needs to display. */
export interface ArchiveDocument {
  id: string;

  /** Opened file or folder path, including the outer file for containers. */
  path: string;

  /**
   * Tab display name. Folder archives use the game name or parent folder name.
   * customName overrides either.
   */
  title: string;

  /**
   * Opened folder name for a folder archive, such as AudioRes. Shown after the
   * title. Other archives use inner and have a null subtitle.
   */
  subtitle?: string | null;

  /**
   * The shortest part of the path that distinguishes same-named tabs across
   * windows.
   */
  qualifier?: string | null;

  customName?: string | null;

  /**
   * The detected game. icon is a PNG or JPEG data URI from the game's
   * metadata. Renaming the tab doesn't change it.
   */
  game?: ArchiveGame | null;

  /** Target console, or "Switch / Switch 2" when either can use the format. */
  platform: string;

  /** Sound library used by the format, such as "NW4R" or "JAudio2". */
  family?: string;

  /**
   * Whether family is the console SDK's library.
   */
  sdkFamily?: boolean;

  /** Saving is unsupported and edits are refused. */
  readOnly?: boolean;

  /**
   * Archive path inside the opened file, such as Sound/sound_data.sdat in a
   * DS ROM. Null for standalone files and folders. Identifies the archive
   * for saving and Reveal as well as sound caches.
   */
  inner: string | null;

  /**
   * The ID of the tab containing this archive. A ROM's archives share one tab.
   * The page switches between those archives within that tab.
   */
  group?: string;

  /** Whether this is the archive its tab currently shows or last showed. */
  shown?: boolean;
  summary: ArchiveSummary;
  externalFiles: ExternalFiles;

  /**
   * Background diagnosis results offered for review in the sound list. Null
   * until diagnosis finishes.
   */
  problems?: ArchiveProblems | null;

  /** Opened with damaged data after a normal open failed. */
  damaged?: boolean;

  /** The archive has unsaved edits. */
  dirty: boolean;
  sequenceDraftCount?: number;

  /**
   * Changes with every edit and undo or redo. Undo restores an earlier number.
   * Compare revisions for equality rather than order.
   */
  editRevision: number;

  /**
   * Single sound file opened on its own, such as a BFSTM. Its tab shows one
   * sound and saving preserves its native file format.
   */
  file?: SoundFile | null;

  /**
   * View state waiting to be applied after a tab moves from another window. The
   * page acknowledges the handoff with desktop.receivedArchiveTab.
   */
  handoff?: TabHandoff;
}

/**
 * The kind and format of a sound file opened on its own.
 */
export interface SoundFile {
  kind: "STRM" | "WAVE" | "SEQ" | "BANK" | "WSD" | "WARC";
  format: string;
}

/**
 * Counts of external files and missing files, including streams and wave
 * archives. kinds counts only missing files and omits kinds with none missing.
 */
export interface ExternalFiles {
  total: number;
  missing: number;
  kinds: Partial<Record<MissingFileKind, number>>;
}

/** This window's open archives and selected archive at one host revision. */
export interface ArchiveState {
  revision: number;

  /** Archives owned by this window. */
  documents: ArchiveDocument[];
  activeId: string | null;

  /** An open dialog is up or archives are opening. */
  opening: boolean;

  /** Names of the files that open now, the current one first. */
  openingNames?: string[];

  /**
   * How many archives windows are open. With more than one, a window's only
   * tab can be dragged into another.
   */
  windowCount?: number;
}

/**
 * An archive edit or undo/redo notification from desktop.onArchiveChange. The
 * archive state with the new editRevision arrives first.
 */
export interface ArchiveChange {
  id: string;
  action: "edit" | "undo" | "redo";

  /** Edit description, such as "Change SE_JUMP". */
  description: string | null;
  editRevision: number;
  dirty: boolean;
}

/** The diagnosis problem count, matching Check archive. */
export interface ArchiveProblems {
  count: number;

  /**
   * Every problem is a warning fixed by changing only how data is stored. No
   * data is lost. Other tools can leave archives in this state.
   */
  storedOnly: boolean;
}

/** An archive failure or warning for the page to display. */
export interface ArchiveError {
  /**
   * Identifies an error delivered both as an event and by
   * desktop.takeArchiveErrors. The page uses this ID to avoid showing the error
   * twice. Page-created errors have no ID.
   */
  id?: string;
  title: string;

  /**
   * One line per failed item when several fail, such as archives inside a ROM.
   */
  message: string;

  /** Technical text shown under Details for bug reports. */
  details?: string;

  /**
   * Defaults to "error". "notice" describes partial failure, such as one
   * missing archive in a DS game. "warning" describes a result that may fail
   * in-game, such as a save exceeding game memory. Both display less
   * prominently.
   */
  kind?: "error" | "notice" | "warning";

  /** Damaged archives that failed to open and can be offered for repair. */
  repairs?: RepairTarget[];
}

/** A remembered archive path and whether it still exists. */
export interface RecentArchive {
  name: string;
  path: string;
  exists: boolean;
}

/** A game title read from metadata, with optional artwork as a data URI. */
export interface ArchiveGame {
  name: string;
  from: "banner" | "metadata" | "rom";
  icon?: string;
}

export type {
  SoundFilterOption,
  SoundFilters,
  SoundPage,
  SoundQuery,
  SoundRow,
  SoundStateName,
  SoundStateSummary,
  SoundStates,
} from "./soundList";

export type { SoundListHandoff, TabDetach, TabDrop, TabHandoff } from "./tabs";
