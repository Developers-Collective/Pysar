// The stream and wave inspectors' data and edits (src/sounds/StreamInspector.tsx,
// WaveInspector.tsx, pysar/ui/views/details.py). Settings the platform doesn't store or its
// games ignore are left out, and the inspectors hide them.

export interface PlayerChoice { id: number; name: string }

/** How a sound behaves when the game plays it in 3D space */
export interface Sound3DSettings {
  /** Bits that turn 3D processing off: 1 volume, 2 pan, 4 surround pan, 8 priority.
      16 turns the 3D filter on. Other bits are preserved. */
  flags: number;
  /** 1 logarithmic, 2 linear */
  decayCurve: number;
  /** Volume factor per unit of distance. 0.5 halves it. */
  decayRatio: number;
  /** Doppler pitch shift strength. 32 is natural. */
  dopplerFactor: number;
}

export interface SoundSettings {
  /** 127 is full volume. Higher amplifies up to about 2x. */
  volume: number;
  playerPriority: number;
  /** Absent for sounds without a player, like DS streams */
  playerId?: number;
  /** Wii Remote speaker low pass filter. 0 is off. */
  remoteFilter?: number;
  /** 0 dual, 1 balance */
  panMode?: number;
  /** 0-8. See PAN_CURVES in src/sounds/SoundSettingsFields.tsx. */
  panCurve?: number;
  /** Which game actor plays the sound, 0-3 */
  actorPlayerId?: number;
  /** Values only the game reads. Length is the platform's limit (SettingLimits.userParams). */
  userParams?: number[];
  sound3d?: Sound3DSettings;
  /** 3DS and Wii U: play on the front speakers, bypassing surround */
  frontBypass?: boolean;
  /** Switch bits the game reads from the sound table record (JAudio only) */
  gameSwitches?: number;
}

/** A stream track as newer archives store it (3DS from 2.3, Wii U) */
export interface StreamTrackSettings {
  /** Zero-based stream channels */
  channels: number[];
  volume?: number;
  pan?: number;
  surroundPan?: number;
  mainSend?: number;
  /** Low pass cutoff. 64 leaves it open. */
  lpfFreq?: number;
}

export interface StreamSettings extends SoundSettings {
  /** Stream channels to reserve. 0 reserves all, as older archives store it. */
  channelCount?: number;
  /** One bit per playing track */
  trackFlags?: number;
  /** In samples (Wii) */
  startPosition?: number;
  pitch?: number;
  mainSend?: number;
  /** One per effect bus (SettingLimits.auxBuses) */
  fxSends?: number[];
  tracks?: StreamTrackSettings[];
}

export interface WaveSettings extends SoundSettings {
  channelPriority?: number;
  /** Whether channels keep their priority while they release */
  releasePriorityFix?: boolean;
}

/** The wave sound data entry a wave sound plays. Its first note, on every platform. */
export interface WaveEntrySettings {
  /** Playback speed multiplier */
  pitch: number;
  volume: number;
  pan: number;
  surroundPan: number;
  /** The key that plays the wave at its recorded pitch */
  originalKey: number;
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
}

/** The platform's limits */
export interface SettingLimits {
  userParams: number;
  auxBuses: number;
  streamChannels: number;
  streamTracks: number;
  /** The Wii stores the 3D decay ratio in steps of 1/256. null for no rounding. */
  decayRatioSteps: number | null;
  /** 127, or 255 on JAudio */
  maxPriority?: number;
  /** Highest gameSwitches value. JAudio2 stores 16 bits and JAudio1 32. */
  gameSwitches?: number;
}

/** A stream or wave file's header facts, read without decoding */
export interface AudioInfo {
  codec: string;
  sampleRate: number;
  channels: number;
  samples: number;
  /** Seconds */
  duration: number;
  /** In samples, end exclusive */
  loop: { start: number; end: number } | null;
  /** The file format's version */
  version: string;
}

interface SoundDetails {
  soundId: number;
  name: string;
  /** The full source identifier of an audio collection entry */
  sourceName?: string | null;
  /** "DS", "Wii", "3DS" or "Wii U" */
  platform: string;
  players: PlayerChoice[];
  /** Groups that store the sound's file */
  groups: string[];
  /** Sound sets the game loads together (3DS, Wii U) */
  soundSets: string[];
  /** The sound's file id in the archive */
  fileId: number | null;
  /** Settings safe mode locks because the original game reads them */
  protected: string[];
  /** Why the sound plays nothing, like a wave entry with no note. null if it plays (see SoundRow.empty). */
  empty?: string | null;
  limits: SettingLimits;
  /** Why the audio can't be read, like a missing stream file */
  audioError: string | null;
  /** Peak per audio slice, as a fraction of full scale */
  peaks: number[] | null;
  /** The host is still computing peaks. Ask again shortly. */
  peaksPending: boolean;
}

/** A stream sound's file location */
export interface StreamFile {
  /** Like ".bcstm" */
  extension: string;
  /** Stored next to the archive rather than inside it */
  external: boolean;
  /** The path the archive stores, relative to the archive */
  storedPath: string | null;
  /** Where it is, or where it should be if missing */
  path: string | null;
  /** "replaced" means new audio that saving writes there. "none" means no file at all. */
  status: "stored" | "found" | "missing" | "replaced" | "none";
  size: number | null;
  /** A prefetch stream plays its start immediately (newer Wii U archives) */
  prefetch?: boolean;
  /** "STREAM", or "AAC" for files Pysar can't read (3DS, Wii U) */
  fileType?: string;
  /** Safe mode locks the stored path of an original game file because the game looks it up
      by that path. Absent for files inside the archive. */
  pathProtected?: boolean;
  /** Other sounds playing the same file. Their stored path changes with it. Absent for files inside the archive. */
  sharedWith?: number;
}

export interface StreamAudio extends AudioInfo {
  /** The archive's tracks for the sound, else the stream's own (tracksFrom) */
  tracks: { channels: number[]; volume: number; pan: number }[];
  tracksFrom: "archive" | "stream";
}

/** What a Switch recording (Alto) lets the inspector change, besides its loop */
export interface RecordingInfo {
  /** Encodings a replacement can use, as BWAV codec numbers. Opus only where the game uses it. */
  codecs: { value: number; label: string }[];
  /** The BARS keeps a prefetch copy and the full recording streams from its own file */
  streamed: boolean;
  /** BARS resources that store or prefetch the recording */
  resources: string[];
  /** Sounds playing the recording, this one included */
  sounds: number;
  /** Where saving writes the mod, null before the first save */
  modFolder: string | null;
}

export interface StreamDetails extends SoundDetails {
  settings: StreamSettings;
  file: StreamFile;
  audio: StreamAudio | null;
  /** Alto only */
  recording?: RecordingInfo | null;
}

/** desktop.replaceStreamAudio's result. replaced is false when cancelled. */
export type StreamReplaceResult = { replaced: boolean; editRevision?: number; dirty?: boolean } | { error: string };

/** desktop.exportStream's result. error is null when the dialog was cancelled. */
export interface StreamExport {
  saved: boolean;
  error: string | null;
  path?: string;
}

export interface WaveEntry {
  /** Index into the sound's wave sound data entries */
  index: number;
  settings: WaveEntrySettings | null;
  /** Values used where the file doesn't set them. Wii: key 60, volume 127, no hold.
      Newer platforms: key 64, volume 96, hold 127. */
  defaults: WaveEntrySettings;
  /** Settings the file stores. The others play at their defaults and can't be edited.

      Only older Wii files store fewer: version 1.0 has no pitch or pan, and the betas store only the wave. */
  stored: (keyof WaveEntrySettings)[];
  /** Why some settings aren't stored. null if all are. */
  unstored: string | null;
  error: string | null;
}

export interface WaveInfo {
  /** null when there's none, like on the Wii where waves live in the wave sound data */
  archive: string | null;
  archiveId: number | null;
  /** The wave's index in its wave archive. count is the archive's total. */
  index: number;
  count: number;
  /** Like ".bfwav" */
  extension: string;
}

export interface WaveDetails extends SoundDetails {
  settings: WaveSettings;
  entry: WaveEntry;
  wave: WaveInfo | null;
  audio: AudioInfo | null;
}

/** Only the settings that change */
export type SoundSettingsPatch = Partial<Omit<SoundSettings, "sound3d">> & { sound3d?: Partial<Sound3DSettings> };
export type StreamTrackPatch = { index: number } & Partial<Omit<StreamTrackSettings, "channels">>;
export type StreamEntryPatch = SoundSettingsPatch & Partial<Omit<StreamSettings, keyof SoundSettings | "tracks">> & {
  tracks?: StreamTrackPatch[];
  /** A new StreamFile.storedPath, relative with forward slashes. The file isn't moved. The sound plays whatever is there. */
  storedPath?: string;
  /** Alto: the recording's loop in samples, end exclusive. null stops it looping. */
  loop?: { start: number; end: number } | null;
};
export type WaveEntryPatch = SoundSettingsPatch & Partial<Omit<WaveSettings, keyof SoundSettings>> & { entry?: Partial<WaveEntrySettings> };

/** The edit's outcome with the updated details, or why it was refused */
export type EditResult<T> = { changed: boolean; dirty: boolean; editRevision: number; details: T } | { error: string };
export type StreamEditResult = EditResult<StreamDetails>;
export type WaveEditResult = EditResult<WaveDetails>;
