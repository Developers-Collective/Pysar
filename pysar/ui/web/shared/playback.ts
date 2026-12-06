/** Kinds of external files that a sound can depend on. */
export type MissingFileKind = "stream" | "waveArchive" | "bank" | "sequence" | "waveSound" | "file";

/**
 * An external file missing from the location stored in the archive, such as a
 * stream file or a wave archive. resolvedPath is where the host looked first.
 */
export interface MissingFile {
  storedPath: string;
  resolvedPath: string | null;
  kind: MissingFileKind;
}
export type FileSearchMode = "file" | "folder";

/** Missing-file matches found in a folder, including ambiguous matches. */
export interface FileSearchFolderResult {
  matched: number;
  total: number;
  ambiguous: number;
  currentResolved: boolean;
}
export type FileSearchResult = true | FileSearchFolderResult | { error: string } | null;

/**
 * The tracks or variation to play, optionally from a sequence draft.
 *
 * Pass a sequenceDraft token from desktop.prepareSequencePreview to replace the
 * stored sequence with a draft. Tracks and variation still apply. An
 * eventPreview token plays prepared event or stream-region audio. An eventLive
 * token plays a live Alto event. Neither token can combine with another
 * selection field.
 */
export interface PreviewSelection {
  tracks?: number[];
  variation?: string;
  sequenceDraft?: string;
  eventPreview?: string;
  eventLive?: string;
}

/** Tracks and variations available for a sound or sequence draft. */
export interface PreviewOptions {
  kind: "none" | "tracks" | "variations";

  /** Selectable tracks. Sequence tracks can combine with a variation. */
  tracks: PreviewTrack[];
  variations: PreviewVariation[];

  /**
   * False while the host is still finding options. Further results arrive
   * through desktop.onPreviewOptions.
   */
  complete: boolean;
}

/**
 * Options discovered after getPreviewOptions returned. The sequenceDraft token
 * identifies the draft when these options belong to a draft.
 */
export interface PreviewOptionsUpdate {
  documentId: string;
  soundId: number;
  options: PreviewOptions;
  sequenceDraft?: string;
}

/** Check whether a value contains supported host playback options. */
export function validPreviewSelection(value: unknown): value is PreviewSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const allowed = ["tracks", "variation", "sequenceDraft", "eventPreview", "eventLive"];
  if (Object.keys(value).some(key => !allowed.includes(key))) {
    return false;
  }

  const tracks = "tracks" in value ? value.tracks : undefined;
  const variation = "variation" in value ? value.variation : undefined;
  const sequenceDraft = "sequenceDraft" in value ? value.sequenceDraft : undefined;
  const eventPreview = "eventPreview" in value ? value.eventPreview : undefined;
  const eventLive = "eventLive" in value ? value.eventLive : undefined;

  // An event token selects its own audio. Track and draft choices cannot be
  // combined with either kind of event preview.
  if (eventPreview !== undefined || eventLive !== undefined) {
    if (!validPreviewToken(eventPreview ?? eventLive)) {
      return false;
    }

    const bothEvents = eventLive !== undefined && eventPreview !== undefined;
    const soundOptions = sequenceDraft !== undefined || variation !== undefined || tracks !== undefined;
    if (bothEvents || soundOptions) {
      return false;
    }
  }

  if (sequenceDraft !== undefined && !validPreviewToken(sequenceDraft)) {
    return false;
  }

  // Limit incoming selections to 32 track indices and 100 characters for a
  // variation ID.
  const validVariation = variation === undefined || (typeof variation === "string" && variation.length <= 100);

  return validPreviewTracks(tracks) && validVariation;
}

function validPreviewToken(value: unknown): boolean {
  // Host preview tokens use the 36-character UUID spelling.
  return typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
}

function validPreviewTracks(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }

  if (!Array.isArray(value) || value.length === 0 || value.length > 32) {
    return false;
  }

  return value.every(index => Number.isSafeInteger(index) && index >= 0 && index < 32);
}

/** A playback loop in seconds, or a repeat of the whole sound. */
export interface PreviewLoop {
  kind: "sequence" | "region" | "repeat";
  start: number | null;
  end: number | null;
  oneShotDuration?: number | null;

  /**
   * The sound ends with held notes, such as a zero-length note on a looping
   * wave. The game holds those notes until it stops the sound. The duration
   * covers one pass and Loop keeps the notes held.
   */
  holds?: boolean;
}

/** The track's held keys as a 128-bit mask in little-endian hex. */
export interface PreviewNoteTrack {
  track: number;
  keys: string;
}

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "ended" | "error";

/** The host player's position and status at one playback revision. */
export interface PlaybackState {
  /**
   * Every play, seek and stop starts a new revision. States with an older one
   * are stale.
   */
  revision: number;
  documentId: string | null;
  soundId: number | null;
  status: PlaybackStatus;

  /** Position in seconds, never past duration. */
  position: number;

  /** Duration in seconds, or null until the host can time the sound. */
  duration: number | null;

  /** The host is still timing the sound. */
  timing: boolean;
  loop: PreviewLoop | null;
  looping: boolean;
  error: string;

  /**
   * The error is that pysar_core can't play this sound yet. The player bar
   * shows it quietly.
   */
  unsupported?: boolean;

  /**
   * The file the sound needs that's missing, when that's why it can't play.
   * error says it in words.
   */
  missingFile: MissingFile | null;

  /**
   * Keys held at the current position, as a PreviewNoteTrack.keys mask.
   * noteTracks splits them per track.
   */
  notes: string;
  noteTracks: PreviewNoteTrack[];
}

/** A selectable track and the audio channels it plays. */
export interface PreviewTrack {
  id: number;
  label: string;
  channels: number[];
}

/** A named sequence variation that can be selected for playback. */
export interface PreviewVariation {
  id: string;
  label: string;
  description: string;
}

/**
 * The sound shown in the system's media controls. The title is the sound name,
 * like "SEQ_O_EARTH". The artist is its game.
 */
export interface NowPlaying {
  title: string;

  /** The game, or the archive's title without a known game. */
  artist: string;

  /** The archive's title. */
  album: string;
  playing: boolean;

  /** Position in seconds. */
  position: number;

  /** Duration in seconds, or null until the sound has been timed. */
  duration: number | null;
  canPrevious: boolean;
  canNext: boolean;

  /** The game's icon as a PNG or JPEG data URL. */
  artwork: string | null;
}

/** An action from the system's media controls, such as a media key. */
export interface MediaControl {
  action: "play" | "pause" | "toggle" | "stop" | "next" | "previous" | "seek";

  /** Seek position in seconds. */
  position: number | null;
}
