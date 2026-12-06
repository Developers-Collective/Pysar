import type { BankEnvelope, JAudioEffect, JAudioInstrument } from "./bankInstruments";
import type { ListPermissions } from "./listEdits";

/**
 * A wave archive a bank plays from.
 *
 * The index is null for raw wave data in the oldest Wii banks. The name may be
 * generated. The own flag means a Wii bank file carries its own wave archive.
 */
export interface BankWaveArchive {
  index: number | null;
  name: string;
  own: boolean;
}

/** A bank list row with program and sound counts. */
export interface BankRow {
  /** Bank index in the archive. */
  index: number;

  /** Generated when named is false. Generated names cannot filter sounds. */
  name: string;
  named: boolean;

  /**
   * Programs that play something. null when the file can't be read (see
   * error).
   */
  programs: number | null;
  waveArchives: BankWaveArchive[];

  /** Number of sounds using this bank. */
  sounds: number;
  error: string | null;
}

/** An archive's bank listing at a specific edit revision. */
export interface BankList {
  editRevision: number;

  /** Console name, such as "DS" or "Wii". */
  platform: string;

  /** The list edits the archive takes: new, move, delete and rename. */
  can: ListPermissions;
  banks: BankRow[];
}

/**
 * The ways a bank program chooses a wave, as named by pysar_core.
 *
 * DS programs can be single, psg, noise, direct pcm, null, drum set or key
 * split. Other platforms store single or velocity split programs. They also use
 * key regions without distinguishing drum sets from key splits.
 */
export type ProgramKind =
  | "single"
  | "psg"
  | "noise"
  | "direct pcm"
  | "null"
  | "drum set"
  | "key split"
  | "key regions"
  | "velocity split";

/** A program region's key and velocity ranges with playback settings. */
export interface BankRegion {
  /** Inclusive key range within 0 through 127. */
  keys: [number, number];

  /** Inclusive velocity range within 0 through 127. */
  velocities: [number, number];

  /** Index into BankDetails.waves. */
  wave: number;

  /** Key that plays the wave at its recorded pitch. */
  rootKey: number;

  /** Pitch multiplier, with 1 preserving recorded pitch. */
  tune: number;

  /** Stored volume, with 127 as nominal full volume. */
  volume: number;

  /** Pan position from 0 to 127, with 64 at the center. */
  pan: number;
  envelope: BankEnvelope;

  /** Play to the wave's end regardless of note length. */
  ignoresNoteOff: boolean;

  /** Notes in the same group cut each other off. 0 for none. */
  alternateAssign: number;

  /** DSP resampling mode: 0 is polyphase, 1 is linear and 2 is none. */
  interpolation: number;

  /** Surround position from 0 at the front to 127 at the back. */
  surroundPan: number;

  /**
   * JAudio: the envelope is a table the settings only approximate. Edits other
   * than the release replace it.
   */
  envelopeTable?: boolean;

  /** JAudio drum-key effects shared by this key's velocity regions. */
  effects?: JAudioEffect[];
}

/**
 * A program that plays something. JAudio programs keep their own stores and
 * carry jaudio.
 */
export interface BankProgram {
  number: number;
  kind: ProgramKind | null;
  regions: BankRegion[];
  stores?: BankStores;
  jaudio?: JAudioInstrument;
}

/**
 * A wave from a wave archive, or on the DS a PSG square (duty 0-7) or noise.
 * error says why the wave's format isn't known.
 */
export interface BankWave {
  number: number;
  kind: "wave" | "psg" | "noise";
  duty: number | null;
  waveArchive: BankWaveArchive | null;
  index: number | null;
  sampleRate: number | null;
  sampleCount: number | null;
  channels: number | null;
  loops: boolean | null;
  error: string | null;
}

/**
 * A sequence that uses the bank. slot is its first bank slot holding this
 * bank.
 */
export interface BankSound {
  soundId: number;
  name: string;
  soundType: string;
  slot: number;
}

/** A bank's programs and waves with the settings its platform can edit. */
export interface BankDetails {
  index: number;
  name: string;
  named: boolean;
  platform: string;
  editRevision: number;
  waveArchives: BankWaveArchive[];
  programs: BankProgram[];

  /** Indexed by BankRegion.wave. */
  waves: BankWave[];

  /** At most 1000. soundCount is the total. */
  sounds: BankSound[];
  soundCount: number;

  /** Reason programs cannot be read, or null after a successful read. */
  error: string | null;

  /**
   * The platform's bank file extension, also offered on export. null if the
   * bank has no file.
   */
  fileExtension: string | null;

  /** Whether the bank has stored data required for DLS or SF2 import. */
  canImport: boolean;

  /** Region settings supported by the bank format. */
  stores: BankStores;

  /** Reason region editing is unavailable, or null when allowed. */
  editProblem: string | null;

  /** Inclusive JAudio program-number ranges for instruments and drum sets. */
  programNumbers?: { instruments: [number, number]; drumSets: [number, number] };

  /**
   * Indexes of the other banks that play the same file. Editing one changes
   * them too.
   */
  sharesFileWith: number[];
}

/**
 * Region settings stored by a platform's banks beside the wave.
 *
 * The DS stores no hold, volume, tune or velocities. Only 3DS, Wii U and
 * Switch banks store interpolation and surround pan. JAudio programs declare
 * their own settings in BankProgram.stores. They have no root key or play-out
 * setting. Envelopes belong to the instrument. Each drum key has its own pan
 * and release. Other platforms store settings per region and omit the
 * JAudio-specific fields.
 */
export interface BankStores {
  hold: boolean;
  volume: boolean;
  tune: boolean;
  velocities: boolean;
  alternateAssign: boolean;
  interpolation: boolean;
  surroundPan: boolean;
  pan?: boolean;
  rootKey?: boolean;
  playsToEnd?: boolean;

  /** False when play-to-end regions have no release setting, as on the DS. */
  releaseToEnd?: boolean;

  /**
   * Where the envelope is kept: per region, once for the program, only a
   * release, or not at all.
   */
  envelope?: "region" | "program" | "release" | "none";
}

/**
 * A wave available to a bank, including DS PSG squares and noise.
 *
 * The number identifies the wave within the bank. Null means the bank has not
 * numbered the wave yet. Choosing the wave assigns a number through
 * desktop.setBankRegionsWave.
 *
 * 3DS, Wii U and Switch banks list the waves they play. A DS bank references
 * four wave archives.
 */
export interface BankWaveChoice {
  number: number | null;
  kind: "wave" | "psg" | "noise";
  duty: number | null;
  waveArchive: BankWaveArchive | null;
  index: number | null;
  sampleRate: number | null;
  sampleCount: number | null;
  channels: number | null;
  loops: boolean | null;
  error: string | null;
}

/**
 * All waves available from the bank's wave archives, ordered by archive then
 * index.
 */
export interface BankWaveChoices {
  editRevision: number;
  waves: BankWaveChoice[];
}

/**
 * Select a wave by bank number or by archive and wave index. A null
 * waveArchive selects the bank file's own waves. PSG squares and noise must
 * be selected by bank number.
 */
export type BankWavePick = { number: number } | { waveArchive: number | null; index: number };

export type {
  BankClipboard,
  BankExport,
  BankImport,
  BankNoteRequest,
  BankProgramAdded,
  BankProgramsAdded,
  BankRegionEdit,
  BankRegionsEdited,
  InstrumentFile,
  InstrumentPreset,
} from "./bankEdits";
export type {
  BankEnvelope,
  JAudioEffect,
  JAudioInstrument,
  JAudioInstrumentEdit,
  JAudioLimits,
  JAudioOscillator,
  JAudioPoint,
  JAudioTable,
  JAudioTarget,
} from "./bankInstruments";
export type { BankKeyUse, BankProgramUse, BankUsage } from "./bankUsage";
