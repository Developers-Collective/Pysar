// Wave archives and their waves for browsing and editing. Banks and wave sound
// data identify waves by archive and index.
//
// DS waves live in SWARs. Wii waves live in RWARs beside banks and wave
// sound data, or in raw wave data in older files. 3DS and Wii U waves live
// in CWARs and FWARs. The host lists all these as wave archives in order.

import type { UndoPoint } from "./listEdits";

/** A wave archive's owners and wave count for the Waves list. */
export interface WaveArchiveSummary {
  index: number;

  /** Null when unnamed, as on the Wii and in many newer games. */
  name: string | null;

  /**
   * The archive's name if present. Otherwise an owner label such as "BANK_SE
   * +2", or "Wave archive 12" if no owner is known.
   */
  label: string;

  /**
   * Unnamed archives only: what plays from it. Banks include groups' copies,
   * like "BANK_SE (GROUP_W1)".
   */
  owner: "bank" | "waveSounds" | null;

  /** The first few owners. ownerCount is the total. */
  owners: string[];
  ownerCount: number;

  /**
   * Null when the waves cannot be read. error explains why, such as a missing
   * group file containing the waves.
   */
  count: number | null;
  error: string | null;
}

/** A wave's header facts, read without decoding, and its usage counts. */
export interface WaveRow {
  /** WaveArchiveSummary.index. index is the wave's position in it. */
  archive: number;
  index: number;

  /** The first wave sound by id that plays it. null for none. */
  name: string | null;

  /** "DSP-ADPCM", "IMA-ADPCM", "PCM16" or "PCM8". Empty if unreadable. */
  codec: string;

  /** The file's raw sample format code. */
  code: number | null;
  channels: number;
  sampleRate: number;
  samples: number;

  /** In samples, end exclusive. null for a one-shot. */
  loop: [number, number] | null;

  /** Size in bytes within its wave archive. */
  size: number;

  /** Count of bank programs using the wave, including groups' bank copies. */
  instruments: number;
  sounds: number;

  /**
   * Why the wave cannot be read. Channel and sample counts are then zero. The
   * codec is empty and code and loop are null.
   */
  error?: string;
}

/** Wave archives and their waves at one archive edit revision. */
export interface WaveList {
  /** ArchiveDocument.editRevision at the time of the list. */
  editRevision: number;

  /** "DS", "Wii", "3DS" or "Wii U". */
  platform: string;

  /** Wave file extension, like ".bcwav". */
  extension: string;

  /**
   * Whether a wave that nothing plays can be deleted. It's false for JAudio
   * games. They find their waves by ID.
   */
  canDelete: boolean;
  archives: WaveArchiveSummary[];

  /** Sorted by wave archive, then index. */
  waves: WaveRow[];
}

/**
 * Inclusive key and velocity ranges a region plays the wave on. 0-127 covers
 * all.
 */
export interface WaveRegionUse {
  keys: [number, number];
  velocities: [number, number];
}

/**
 * A bank program that plays the wave. bankId is the bank's index in the
 * archive.
 */
export interface WaveInstrumentUse {
  bankId: number;

  /** The bank's name, or "Bank 3" if unnamed. */
  bank: string;
  program: number;

  /**
   * Set for a group's copy of the bank file. Some games load that instead.
   * null for the bank's own.
   */
  group: string | null;
  regions: WaveRegionUse[];
}

/** A wave sound that plays the wave directly. */
export interface WaveSoundUse {
  soundId: number;
  name: string;
  type: "WAVE";
}

/**
 * A bank whose instruments play the wave. sounds counts the sequences using
 * the bank.
 */
export interface WaveBankUse {
  bankId: number;

  /** null when unnamed. The search's bank: chip can't find those. */
  name: string | null;
  sounds: number;
}

/**
 * Per-slice min and max over all channels, from -1 to 1. Both arrays have the
 * same length, at most 600.
 */
export interface WavePeaks {
  min: number[];
  max: number[];
}

/** A wave's audio facts and the sounds and instruments that use it. */
export interface ArchiveWave {
  editRevision: number;
  platform: string;
  extension: string;
  archive: WaveArchiveSummary;
  row: WaveRow;

  /** The wave file format's version, like "1.2". null if unknown. */
  version: string | null;

  /** Duration in seconds. */
  duration: number;

  /** Null if the wave cannot be decoded. */
  peaks: WavePeaks | null;
  instruments: WaveInstrumentUse[];
  sounds: WaveSoundUse[];
  banks: WaveBankUse[];
}

/** A wave's audio facts and waveform peaks without its usage lists. */
export interface WavePreview {
  row: Pick<WaveRow, "codec" | "code" | "channels" | "sampleRate" | "samples" | "loop" | "size" | "error">;
  peaks: WavePeaks | null;
}

/**
 * desktop.playWave's result. The wave plays until it ends, is stopped, or
 * another wave starts.
 */
export interface WavePlayback {
  /** Token used to stop playback or request its current state. */
  token: string;

  /** Seconds. loop is in seconds too. */
  duration: number;
  loop: { start: number; end: number } | null;

  /** Max play time in seconds for a looping wave. null for a one-shot. */
  limit: number | null;
}

/** Playback state for the last wave played. */
export interface WavePlaybackState {
  token: string | null;
  playing: boolean;

  /** Seconds sent to the output so far, counting every loop pass. */
  elapsed: number;
}

/** desktop.replaceWave's result. replaced is false when cancelled. */
export type WaveReplaceResult =
  | {
      replaced: boolean;
      editRevision?: number;
      dirty?: boolean;
    }
  | { error: string };

/** desktop.deleteWave's result. undo is the edit's point in the history. */
export type WaveDeleteResult =
  | {
      deleted: boolean;
      undo: UndoPoint;
      editRevision: number;
      dirty: boolean;
    }
  | { error: string; details?: string };
