// Exporting several sounds at once (pysar/ui/archives/sound_export.py, web/src/exporting/).

/** "SEQ", "WAVE" or "STRM" */
export type ExportKind = "SEQ" | "WAVE" | "STRM";

export type ExportQuality = "console" | "best";

/** What happens to files already in the folder: numbered new names, replaced, or asked about first */
export type ExistingFiles = "number" | "replace" | "ask";

export interface ExportFormat {
  /** "wav", "native", "midi", "mml" or "opus" */
  value: string;
  /** Like "WAV" or "BRSTM" */
  label: string;
  /** With the dot */
  extension: string;
  /** Loops, fade and quality apply */
  renders: boolean;
  /** Each track can go to a file of its own */
  splits: boolean;
}

export interface ExportKindChoices {
  kind: ExportKind;
  count: number;
  /** Some of these sounds play two or more tracks */
  multitrack: boolean;
  /** The default first */
  formats: ExportFormat[];
}

export interface SoundExportDefaults {
  /** Format value by kind */
  formats: Partial<Record<ExportKind, string>>;
  /** Times the loop of a looping sound plays, 1 to 16 */
  loops: number;
  /** Seconds of fade-out after the last loop, 0 to 60. 0 cuts after the release. */
  fade: number;
  quality: ExportQuality;
  /** Sounds of several tracks export a file per track, in a folder named after the sound */
  split: boolean;
}

/** desktop.getSoundExportChoices. The defaults are the last choices for the platform. */
export interface SoundExportChoices {
  platform: string;
  /** Sounds the archive still has */
  count: number;
  /** The sound's name when there's one */
  name: string | null;
  kinds: ExportKindChoices[];
  qualities: { value: ExportQuality; label: string }[];
  defaults: SoundExportDefaults;
  /** The last folder exported to, null if none or it's gone */
  folder: string | null;
}

export interface SoundExportOptions extends SoundExportDefaults {
  existing: ExistingFiles;
  /** Sent back with each onSoundExportProgress, and what cancelSoundExport and revealSoundExport take */
  token: string;
}

export interface SoundExportProgress {
  token: string;
  done: number;
  total: number;
  /** The file being written, like "SE_JUMP" or "BGM_BOSS - Track 2". null at the end. */
  current: string | null;
  /** How much of the files being rendered is done, in files. The bar shows (done + share) / total. */
  share: number;
}

export interface SoundExportFailure {
  soundId: number;
  name: string;
  error: string;
}

export type SoundExportResult =
  | { status: "done"; token: string; folder: string; written: { soundId: number; path: string }[]; failures: SoundExportFailure[] }
  /** Only with existing "ask". Nothing was written. Export again with "number" or "replace" to the folder.
      A split sound's folder counts as one of the names. */
  | { status: "conflicts"; folder: string; conflicts: string[] }
  | { status: "cancelled" }
  | { status: "error"; error: string };
