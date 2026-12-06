import type { RecordingInfo } from "./recordings";
import type {
  PlayerChoice,
  SettingLimits,
  SoundSettings,
  SoundSettingsPatch,
  StreamSettings,
  StreamTrackPatch,
  WaveEntrySettings,
  WaveSettings,
} from "./soundSettings";
import type { StreamRegions } from "./streamRegions";

/** Stream or wave header facts read without decoding audio. */
export interface AudioInfo {
  codec: string;
  sampleRate: number;
  channels: number;
  samples: number;

  /** Duration in seconds. */
  duration: number;

  /** Loop sample positions, with an exclusive end. Null means no loop. */
  loop: { start: number; end: number } | null;

  /** File format version. */
  version: string;
}

interface SoundDetails {
  soundId: number;
  name: string;

  /** Full source identifier of an audio collection entry. */
  sourceName?: string | null;

  /** Console name, such as "DS" or "Wii". */
  platform: string;
  players: PlayerChoice[];

  /** Names of groups storing the sound's file. */
  groups: string[];

  /** Sound sets loaded together on 3DS and Wii U. */
  soundSets: string[];

  /** File id within the archive, or null if absent. */
  fileId: number | null;

  /**
   * Why the sound plays nothing, like a wave entry with no note. null if it
   * plays (see SoundRow.empty).
   */
  empty?: string | null;
  limits: SettingLimits;

  /** Audio read failure, or null after a successful read. */
  audioError: string | null;

  /** Slice peaks as fractions of full scale, or null if unavailable. */
  peaks: number[] | null;

  /** The host is still computing peaks. Ask again shortly. */
  peaksPending: boolean;
}

/** A stream file's stored path and current resolution status. */
export interface StreamFile {
  /** Native file extension, such as ".bcstm". */
  extension: string;

  /** The file is stored outside the archive. */
  external: boolean;

  /** Path stored relative to the archive, or null for embedded files. */
  storedPath: string | null;

  /** Resolved or expected disk path, or null when no path applies. */
  path: string | null;

  /**
   * "replaced" means new audio that saving writes there. "none" means no file
   * at all.
   */
  status: "stored" | "found" | "missing" | "replaced" | "none";
  size: number | null;

  /** A prefetch file supplies the start of the audio for immediate playback. */
  prefetch?: boolean;

  /** Container kind, such as "STREAM" or "AAC" for an ADTS AAC file. */
  fileType?: string;

  /**
   * Other sounds playing the same file. Their stored path changes with it.
   * Absent for files inside the archive.
   */
  sharedWith?: number;
}

/** Stream header facts with the tracks that playback uses. */
export interface StreamAudio extends AudioInfo {
  /** Playback tracks from the archive or stream, identified by tracksFrom. */
  tracks: StreamAudioTrack[];
  tracksFrom: "archive" | "stream";
}

/** A stream sound's settings and file facts for Details. */
export interface StreamDetails extends SoundDetails {
  settings: StreamSettings;
  file: StreamFile;
  audio: StreamAudio | null;

  /**
   * How long the sound plays in seconds: its audio at the sound's pitch, up
   * to the loop end. A higher pitch makes it shorter than audio.duration.
   * null when the host can't time the sound.
   */
  played: number | null;

  /** Recording metadata for Alto sounds. */
  recording?: RecordingInfo | null;

  /**
   * Regions from 3DS, Wii U and Switch streams. Null for unsupported formats.
   */
  regions?: StreamRegions | null;
}

/** desktop.replaceStreamAudio's result. replaced is false when cancelled. */
export type StreamReplaceResult =
  | {
      replaced: boolean;
      editRevision?: number;
      dirty?: boolean;
    }
  | { error: string };

/**
 * desktop.exportStream's result. error is null when the dialog was cancelled.
 */
export interface StreamExport {
  saved: boolean;
  error: string | null;
  path?: string;
}

/** The first note of a wave sound, with defaults for unstored settings. */
export interface WaveEntry {
  /** Index into the sound's wave sound data entries. */
  index: number;
  settings: WaveEntrySettings | null;

  /**
   * Defaults for settings absent from the file. Wii defaults are key 60 and
   * volume 127 with no hold. Newer platforms use key 64 and volume 96 with
   * hold 127.
   */
  defaults: WaveEntrySettings;

  /**
   * Settings the file stores. The others play at their defaults and can't be
   * edited.
   *
   * Only older Wii files store fewer: version 1.0 has no pitch or pan, and the
   * betas store only the wave.
   */
  stored: (keyof WaveEntrySettings)[];

  /** Why some settings aren't stored. null if all are. */
  unstored: string | null;
  error: string | null;
}

/** The wave archive and index a wave sound plays. */
export interface WaveInfo {
  /**
   * null when there's none, like on the Wii where waves live in the wave sound
   * data.
   */
  archive: string | null;
  archiveId: number | null;

  /** The wave's index in its wave archive. count is the archive's total. */
  index: number;
  count: number;

  /** Native file extension, such as ".bfwav". */
  extension: string;
}

/** A wave sound's settings and audio facts for Details. */
export interface WaveDetails extends SoundDetails {
  settings: WaveSettings;
  entry: WaveEntry;
  wave: WaveInfo | null;
  audio: AudioInfo | null;

  /**
   * How long the sound plays in seconds: its wave at the note's pitch. A
   * higher pitch makes it shorter than audio.duration. null when the host
   * can't time the sound.
   */
  played: number | null;
}

/** Changed stream settings. Omitted fields keep their stored values. */
export type StreamEntryPatch = SoundSettingsPatch &
  Partial<Omit<StreamSettings, keyof SoundSettings | "tracks">> & {
    tracks?: StreamTrackPatch[];

    /**
     * A new StreamFile.storedPath, relative with forward slashes. The file is
     * not moved. The sound plays whatever is there.
     */
    storedPath?: string;

    /**
     * Alto: the recording's loop in samples, end exclusive. null stops it
     * looping.
     */
    loop?: { start: number; end: number } | null;

    /**
     * Alto: each marker's start in samples, in the order of
     * RecordingMetadata.markers. Names and lengths stay.
     */
    markers?: number[];
  };

/** Changed wave settings. Omitted fields keep their stored values. */
export type WaveEntryPatch = SoundSettingsPatch &
  Partial<Omit<WaveSettings, keyof SoundSettings>> & { entry?: Partial<WaveEntrySettings> };

/** Edit outcome with updated details, or a refusal message. */
export type EditResult<T> =
  | {
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      details: T;
    }
  | { error: string };
export type StreamEditResult = EditResult<StreamDetails>;

/**
 * desktop.addStreamRegionsFromFile's result. cancelled when the picker was
 * closed.
 */
export type StreamRegionsResult = StreamEditResult | { cancelled: true };
export type WaveEditResult = EditResult<WaveDetails>;

/** A playback track's channels and stored volume and pan. */
export interface StreamAudioTrack {
  channels: number[];
  volume: number;
  pan: number;
}

export type { RecordingInfo, RecordingMarker, RecordingMetadata } from "./recordings";
export type {
  PlayerChoice,
  SettingLimits,
  Sound3DSettings,
  SoundSettings,
  SoundSettingsPatch,
  StreamSettings,
  StreamTrackPatch,
  StreamTrackSettings,
  WaveEntrySettings,
  WaveSettings,
} from "./soundSettings";

export type { StreamRegion, StreamRegionEdit, StreamRegions } from "./streamRegions";
