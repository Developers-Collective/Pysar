/** The kind of sound being exported. */
export type ExportKind = "SEQ" | "WAVE" | "STRM";

export type ExportQuality = "console" | "best";

/**
 * What happens to files already in the folder: numbered new names, replaced,
 * or confirmed with the user first.
 */
export type ExistingFiles = "number" | "replace" | "ask";

/** An output format and the rendering options it supports. */
export interface ExportFormat {
  /** "wav", "native", "midi", "mml" or "opus". */
  value: string;

  /** Display label, like "WAV" or "BRSTM". */
  label: string;

  /** File extension including the dot. */
  extension: string;

  /** Whether loops, fade and quality apply. */
  renders: boolean;

  /** Whether each track can go to a file of its own. */
  splits: boolean;
}

/** Available output formats for one kind of selected sound. */
export interface ExportKindChoices {
  kind: ExportKind;
  count: number;

  /** Some of these sounds play two or more tracks. */
  multitrack: boolean;

  /** Formats in display order, with the default first. */
  formats: ExportFormat[];
}

/** Remembered export choices for a platform. */
export interface SoundExportDefaults {
  /** Format value by kind. */
  formats: Partial<Record<ExportKind, string>>;

  /** Times the loop of a looping sound plays, 1 to 16. */
  loops: number;

  /**
   * Seconds of fade-out after the last loop, from 0 to 60. Zero stops playback
   * after the release.
   */
  fade: number;
  quality: ExportQuality;

  /**
   * Export a file per track for multitrack sounds. The files go in a folder
   * named after the sound.
   */
  split: boolean;
}

/**
 * Available export formats and remembered choices for the selected sounds.
 * Defaults are the last choices for this platform.
 */
export interface SoundExportChoices {
  platform: string;

  /** Number of selected sounds that still exist in the archive. */
  count: number;

  /** The sound's name when exactly one sound is selected. */
  name: string | null;
  kinds: ExportKindChoices[];
  qualities: { value: ExportQuality; label: string }[];
  defaults: SoundExportDefaults;

  /** Last export folder, or null if none exists. */
  folder: string | null;
}

/** Export choices with a conflict policy and progress token. */
export interface SoundExportOptions extends SoundExportDefaults {
  existing: ExistingFiles;

  /**
   * The caller's export ID. Progress events return this token. Use the token
   * with cancelSoundExport and revealSoundExport.
   */
  token: string;
}

/** Completed files and partial rendering progress for one export token. */
export interface SoundExportProgress {
  token: string;
  done: number;
  total: number;

  /**
   * The file being written, like "SE_JUMP" or "BGM_BOSS - Track 2". null at
   * the end.
   */
  current: string | null;

  /**
   * Rendering progress measured as a fraction of files. The progress bar shows
   * (done + share) / total.
   */
  share: number;
}

/** A selected sound that could not be exported and the reason. */
export interface SoundExportFailure {
  soundId: number;
  name: string;
  error: string;
}

/** Written files or the reason an export needs attention or stopped. */
export type SoundExportResult =
  | {
      status: "done";
      token: string;
      folder: string;

      /**
       * The files written. The file of a bank that went out with MIDI files
       * counts for the first sound that plays the bank.
       */
      written: { soundId: number; path: string }[];

      /** How many bank files went out with the MIDI files. */
      banks: number;
      failures: SoundExportFailure[];
    }

  /**
   * Only with existing "ask". Nothing was written. Export again with "number"
   * or "replace" to the folder. A split sound's folder counts as one of the
   * names.
   */
  | {
      status: "conflicts";
      folder: string;
      conflicts: string[];
    }
  | { status: "cancelled" }
  | { status: "error"; error: string };
