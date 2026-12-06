/** A player's archive ID and name for a sound's player selector. */
export interface PlayerChoice {
  id: number;
  name: string;
}

/** How a sound behaves when the game plays it in 3D space. */
export interface Sound3DSettings {
  /**
   * 3D processing flags. Mask value 1 disables volume and 2 disables pan. Mask
   * value 4 disables surround pan and 8 disables priority. Mask value 16
   * enables the 3D filter. Other bits are preserved.
   */
  flags: number;

  /** 1 for logarithmic decay, 2 for linear. */
  decayCurve: number;

  /** Volume factor per unit of distance. 0.5 halves it. */
  decayRatio: number;

  /** Doppler pitch shift strength. 32 is natural. */
  dopplerFactor: number;
}

/** Playback settings stored on the sound rather than in its audio file. */
export interface SoundSettings {
  /** 127 is full volume. Higher amplifies up to about 2x. */
  volume: number;
  playerPriority: number;

  /** Absent for sounds without a player, like DS streams. */
  playerId?: number;

  /** Wii Remote speaker low pass filter. 0 is off. */
  remoteFilter?: number;

  /** 0 for dual pan, 1 for balance. */
  panMode?: number;

  /** Pan curve code from 0 to 8. */
  panCurve?: number;

  /** Index of the game actor playing the sound, from 0 to 3. */
  actorPlayerId?: number;

  /**
   * Values only the game reads. Length is the platform's limit
   * (SettingLimits.userParams).
   */
  userParams?: number[];
  sound3d?: Sound3DSettings;

  /** 3DS and Wii U: play on the front speakers, bypassing surround. */
  frontBypass?: boolean;

  /** Switch bits the game reads from the sound table record (JAudio only). */
  gameSwitches?: number;
}

/** A stream track as newer archives store it (3DS from 2.3, Wii U). */
export interface StreamTrackSettings {
  /** Zero-based stream channel indices. */
  channels: number[];
  volume?: number;
  pan?: number;
  surroundPan?: number;
  mainSend?: number;

  /** Low pass cutoff. 64 leaves it open. */
  lpfFreq?: number;
}

/** A stream sound's stored settings, including its reserved channels. */
export interface StreamSettings extends SoundSettings {
  /** Stream channels to reserve. 0 reserves all, as older archives store it. */
  channelCount?: number;

  /** One bit per playing track. */
  trackFlags?: number;

  /** Start position in samples (Wii). */
  startPosition?: number;
  pitch?: number;
  mainSend?: number;

  /** One send level per effect bus (SettingLimits.auxBuses). */
  fxSends?: number[];
  tracks?: StreamTrackSettings[];
}

/** A wave sound's stored settings and channel priority rules. */
export interface WaveSettings extends SoundSettings {
  channelPriority?: number;

  /** Whether channels keep their priority while they release. */
  releasePriorityFix?: boolean;
}

/** Stored playback settings for a wave sound data entry's first note. */
export interface WaveEntrySettings {
  /** Playback speed multiplier. */
  pitch: number;
  volume: number;
  pan: number;
  surroundPan: number;

  /** MIDI key that plays the wave at its recorded pitch. */
  originalKey: number;
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
}

/** The platform's maximum counts and rounding rules for sound settings. */
export interface SettingLimits {
  userParams: number;
  auxBuses: number;
  streamChannels: number;
  streamTracks: number;

  /**
   * The Wii stores the 3D decay ratio in steps of 1/256. null for no rounding.
   */
  decayRatioSteps: number | null;

  /** 127, or 255 on JAudio. */
  maxPriority?: number;

  /** Highest gameSwitches value. JAudio2 stores 16 bits and JAudio1 32. */
  gameSwitches?: number;
}

/** Changed settings. Omitted fields keep their stored values. */
export type SoundSettingsPatch = Partial<Omit<SoundSettings, "sound3d">> & { sound3d?: Partial<Sound3DSettings> };

export type StreamTrackPatch = { index: number } & Partial<Omit<StreamTrackSettings, "channels">>;
