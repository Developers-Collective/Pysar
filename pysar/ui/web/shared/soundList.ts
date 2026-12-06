/** One sound in the host list, with any states already known. */
export interface SoundRow {
  sound_id: number;
  name: string;

  /**
   * The full source identifier when name leaves out the enclosing resource
   * path.
   */
  source_name?: string | null;
  sound_type: string;

  /**
   * "AAC" for a stream sound that plays an ADTS AAC file (3DS, Wii U). Absent
   * for stream files.
   */
  stream_format?: "AAC";
  group_name: string | null;
  player_index: number;

  /**
   * Why the sound plays nothing, such as a sequence ending before its first
   * note. Null means the sound plays or has not been checked yet. A volume of 0
   * does not count as empty.
   */
  empty?: string | null;

  /**
   * States shown as icons after the name. States not known yet are left out.
   */
  states?: SoundStates;

  /**
   * The track count reserved by a sequence or played by a stream's platform.
   * The count is null until known. Sounds without a track count also use null,
   * such as wave sounds and JaiSeq sequences. The tracks pill appears from 2
   * up.
   */
  tracks?: number | null;

  /**
   * The game's event name for a sound the archive doesn't name, like "BGM 0".
   */
  game_name?: string | null;

  /** Added in Pysar, not one of the game's sounds. The row shows an A. */
  added?: boolean;
}

/**
 * Sound states shown as icons, most important first.
 *
 * - missing: required audio is missing or unreadable, such as a stream file
 *   missing from its stored path
 * - empty: it plays nothing (SoundRow.empty)
 * - edited: changed since the last save
 * - holds: its last notes sound until the game stops it
 * - loops: it repeats until the game stops it
 */
export type SoundStateName = "missing" | "empty" | "edited" | "holds" | "loops";

/** Reasons for missing and empty states, or "" for other states. */
export type SoundStates = Partial<Record<SoundStateName, string>>;

/**
 * State counts for sounds checked so far.
 *
 * The complete flag becomes true after every sound has been checked. Until then
 * the host sends desktop.onSoundRowsChanged as it learns more.
 */
export interface SoundStateSummary {
  counts: Record<SoundStateName, number>;
  complete: boolean;

  /**
   * True during the first count after opening. The filters hide counts until
   * the count is complete. Not set when counts come from the cache or for
   * sounds added later.
   */
  counting?: boolean;

  /** Number of archive sounds checked so far. */
  known?: number;
}

/** A slice of the filtered sound list with its starting offset and total. */
export interface SoundPage {
  offset: number;
  total: number;
  rows: SoundRow[];

  /** Counts over all archive sounds, ignoring search and filters. */
  states?: SoundStateSummary;
}

/**
 * The sound list's search as sent to the host.
 *
 * A missing or empty field matches everything. Fields combine with AND and
 * values within a field combine with OR. Name filters match whole names
 * without regard to case.
 */
export interface SoundQuery {
  /** Matches the sound's name or number. */
  text: string;
  kinds?: ("SEQ" | "WAVE" | "STRM")[];
  states?: SoundStateName[];
  players?: string[];

  /** Names of banks used by a sequence. */
  banks?: string[];

  /** Names of groups that store the sound's file. */
  groups?: string[];

  /** Inclusive [first, last] sound ID ranges. */
  ids?: [number, number][];

  /**
   * Match sounds that the group at this index can load but doesn't load yet.
   * The Groups view's Add sounds sheet lists them.
   */
  outsideGroup?: number;
}

/**
 * Players, banks and groups with sounds for search chip suggestions. Each
 * list follows archive order and includes sound counts.
 */
export interface SoundFilters {
  players: SoundFilterOption[];
  banks: SoundFilterOption[];
  groups: SoundFilterOption[];
}

/** A search chip name and the number of sounds it matches. */
export interface SoundFilterOption {
  name: string;
  count: number;
}
