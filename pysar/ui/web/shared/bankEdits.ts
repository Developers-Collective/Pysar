import type { BankEnvelope, JAudioEffect } from "./bankInstruments";

/**
 * New settings for one program region. The region field indexes
 * BankProgram.regions. Omitted settings keep their stored values.
 */
export interface BankRegionEdit {
  region: number;
  rootKey?: number;
  tune?: number;
  volume?: number;
  pan?: number;
  envelope?: Partial<BankEnvelope>;
  ignoresNoteOff?: boolean;
  alternateAssign?: number;
  interpolation?: number;
  surroundPan?: number;

  /** JAudio drum-key effects shared across all velocities of that key. */
  effects?: JAudioEffect[];
}

/**
 * The outcome of editing bank regions.
 */
export type BankRegionsEdited =
  | {
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      notes?: string[];
    }
  | { error: string };

/** The new program's number and archive edit state, or a refusal. */
export type BankProgramAdded =
  | {
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      number: number;
    }
  | { error: string };

/**
 * The added program numbers and archive edit state, or a refusal. The notes
 * describe playback differences caused by settings the bank cannot store.
 */
export type BankProgramsAdded =
  | {
      changed: boolean;
      dirty: boolean;
      editRevision: number;
      numbers: number[];
      notes: string[];
    }
  | { error: string };

/** Programs on the clipboard shared by all windows. */
export interface BankClipboard {
  /** Original program numbers in the source bank. */
  programs: number[];

  /** Source label, such as "BANK_SE of New Super Mario Bros. Wii". */
  source: string;
  platform: string;
}

/** A DLS or SoundFont preset available to import as one program. */
export interface InstrumentPreset {
  index: number;
  name: string;
  bank: number;
  program: number;
  regions: number;
}

/**
 * A file's instrument presets and the token used to import one with
 * desktop.importInstrumentPreset.
 */
export type InstrumentFile =
  | {
      token: string;
      file: string;
      presets: InstrumentPreset[];
    }
  | { error: string };

/** Written bank export paths or a failure message. */
export type BankExport = { paths: string[] } | { error: string };

/**
 * The outcome of replacing a bank's instruments from a SoundFont or DLS file.
 *
 * The warnings describe playback differences from the source file.
 */
export type BankImport =
  | {
      changed: boolean;
      warnings: string[];
      file: string;
      dirty: boolean;
      editRevision: number;
    }
  | { error: string };

/**
 * A bank program note to audition with desktop.pressBankNote. The voice
 * identifies this press until releaseKeyboardNote, as on the sequence keyboard.
 */
export interface BankNoteRequest {
  voice: string;
  program: number;
  key: number;
  velocity: number;
}
