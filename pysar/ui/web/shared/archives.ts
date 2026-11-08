// Archive state, sound list rows and tab handoffs as the host sends them.
export type { StreamDetails, StreamEntryPatch, StreamEditResult, WaveDetails, WaveEntryPatch, WaveEditResult } from "./details";

export interface SoundRow {
  sound_id: number;
  name: string;
  /** The full source identifier when name leaves out the enclosing resource path */
  source_name?: string | null;
  sound_type: string;
  group_name: string | null;
  player_index: number;
  /** Why the sound plays nothing, like a sequence that ends before its first note. null if it
      plays or that isn't known yet. A volume of 0 doesn't count as empty. */
  empty?: string | null;
  /** For the icons after the name (pysar/ui/archives/sound_states.py). States not known yet are left out. */
  states?: SoundStates;
  /** How many tracks it plays: those a sequence reserves, or those a stream's platform plays.
      null for sounds without a count, like wave sounds and JaiSeq sequences, and until it's known.
      The tracks pill shows it from 2 up. */
  tracks?: number | null;
  /** The game's event name for a sound the archive doesn't name, like "BGM 0" (pysar_core's game_side.py) */
  game_name?: string | null;
}

/** Sound states shown as icons, most important first.

    - missing: what it plays isn't there or can't be read, like a stream file not where the archive says
    - empty: it plays nothing (SoundRow.empty)
    - edited: changed since the last save
    - holds: its last notes sound until the game stops it
    - loops: it repeats until the game stops it */
export type SoundStateName = "missing" | "empty" | "edited" | "holds" | "loops";
/** Values are the reason for missing and empty, "" for the others */
export type SoundStates = Partial<Record<SoundStateName, string>>;

/** State counts over the sounds known so far.

    complete turns true once every sound is worked out. Until then the host sends
    desktop.onSoundRowsChanged as it learns more. */
export interface SoundStateSummary {
  counts: Record<SoundStateName, number>;
  complete: boolean;
  /** True during the first count after opening. The filters hide counts until it's done.
      Not set when counts come from the cache (pysar/ui/archives/state_cache.py) or for sounds added later. */
  counting?: boolean;
  /** How many of the archive's sounds are known so far */
  known?: number;
}

export interface SoundPage {
  offset: number;
  total: number;
  rows: SoundRow[];
  /** Over all the archive's sounds, ignoring search and filters */
  states?: SoundStateSummary;
}

/** The sound list's search as sent to the host (pysar/ui/archives/sound_search.py).

    Built by src/sounds/soundSearch.ts. A missing or empty field matches everything. Fields
    combine with AND, values within a field with OR. Names match whole and ignore case. */
export interface SoundQuery {
  /** Matches the name or the number */
  text: string;
  kinds?: ("SEQ" | "WAVE" | "STRM")[];
  states?: SoundStateName[];
  players?: string[];
  /** A sequence's banks */
  banks?: string[];
  /** Groups that store the sound's file */
  groups?: string[];
  /** Inclusive [first, last] id ranges */
  ids?: [number, number][];
}

/** Players, banks and groups that have sounds, in archive order with their counts. For chip suggestions. */
export interface SoundFilters {
  players: SoundFilterOption[];
  banks: SoundFilterOption[];
  groups: SoundFilterOption[];
}
export interface SoundFilterOption { name: string; count: number }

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

export interface ArchiveDocument {
  id: string;
  /** What was opened: the archive's file or folder, or the ROM or container holding it */
  path: string;
  /** The tab's name (pysar/ui/archives/archive_names.py, src/shell/archiveLabel.ts).

      Usually the file name, like pit.nds. A folder archive gets its game's name, else its parent
      folder's. customName overrides both. */
  title: string;
  /** Folder archives only: the opened folder, like AudioRes, shown muted after the title.
      null for other archives. They use inner instead. */
  subtitle?: string | null;
  /** The shortest path piece telling this tab apart from a same-named one in any window, like Kaizo */
  qualifier?: string | null;
  /** Set by Rename Tab…. title then equals it. */
  customName?: string | null;
  /** The detected game. icon is a PNG or JPEG data URI from the game's metadata. Renaming the tab doesn't change it. */
  game?: { name: string; from: "banner" | "sounds" | "config" | "program" | "metadata" | "rom"; icon?: string } | null;
  /** The target console. "Switch / Switch 2" when the format can't tell which. */
  platform: string;
  /** The sound library of its formats, like "NW4R" or "JAudio2" */
  family?: string;
  /** Whether family is the console SDK's library. The badge shows other libraries more quietly. */
  sdkFamily?: boolean;
  /** Pysar can't save it yet, and edits are refused */
  readOnly?: boolean;
  /** The archive's path inside the opened file, like Sound/sound_data.sdat in a DS ROM.
      null for a standalone file or folder. Saving, Reveal and per-sound caches key on it. */
  inner: string | null;
  /** The tab it shows in. A ROM's archives share one, and the page switches between them in it. */
  group?: string;
  /** Whether its tab shows it: the active archive, or the one the tab showed last */
  shown?: boolean;
  summary: ArchiveSummary;
  safeMode: boolean;
  streams: StreamAvailability;
  /** Edits that aren't saved */
  dirty: boolean;
  sequenceDraftCount?: number;
  /** Changes with every edit, undo and redo. Undo restores the earlier number, so compare for
      equality, not order. */
  editRevision: number;
  /** Set while a tab moved in from another window waits for this page to apply it
      (desktop.receivedArchiveTab) */
  handoff?: TabHandoff;
}

export interface StreamAvailability { total: number; missing: number }

export interface ArchiveState {
  revision: number;
  /** This window's tabs only */
  documents: ArchiveDocument[];
  activeId: string | null;
  opening: boolean;
  /** How many archives windows are open. With more than one, a window's only tab can be dragged into another. */
  windowCount?: number;
}

/** A tab's view state, handed to the window it moves to (desktop.detachArchiveTab).
    The host passes it through and adds dropX. */
export interface TabHandoff {
  query: string;
  types: number;
  /** src/shell/tabState.ts' TabView */
  tabView?: string;
  inspected: SoundRow | null;
  sequence: SoundRow | null;
  forwardSequence: SoundRow | null;
  /** The sound list's scroll position and selected row */
  view?: { query: string; types?: number; scrollTop: number; selected: number | null; total?: number };
  /** Sequence editor drafts by sound id, minus the editor state it rebuilds from the text */
  drafts?: [number, Record<string, unknown>][];
  /** Drop position along this window's tab strip, in CSS px from the page's left */
  dropX?: number;
}

/** Where a tab dragged off the strip was dropped, in CSS px from the source page's top left.
    Values can lie outside the page. */
export interface TabDrop {
  /** The pointer position */
  x: number;
  y: number;
  /** A new window's top left, placing its tab under the pointer where it was held */
  windowX: number;
  windowY: number;
  /** The tab strip's vertical extent, the same in every window. A drop within it over another window joins its tabs. */
  stripTop: number;
  stripBottom: number;
}

/** moved: joined another window. opened: got a new window. none: stayed, like a window's only tab. */
export type TabDetach = "moved" | "opened" | "none";

/** An edit, undo or redo of an archive (desktop.onArchiveChange). Arrives after the archive
    state with the new editRevision. */
export interface ArchiveChange {
  id: string;
  action: "edit" | "undo" | "redo";
  /** The edit's name, like "Change SE_JUMP" */
  description: string | null;
  editRevision: number;
  dirty: boolean;
}

/** An archive problem for the page to show, like a file that isn't an archive */
export interface ArchiveError {
  title: string;
  /** One line per item when several failed, like a ROM's archives that didn't open */
  message: string;
  /** Defaults to "error". "notice" is a partial failure, like a DS game missing one sound archive.
      "warning" is a success that may not work in game, like a DS save that outgrew game memory.
      Both show more quietly. */
  kind?: "error" | "notice" | "warning";
}

export interface RecentArchive {
  name: string;
  path: string;
  exists: boolean;
}
