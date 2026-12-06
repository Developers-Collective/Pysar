// What the host's replace calls take and answer (pysar/ui/sounds/replacing.py).
// They live here and not in web/shared because only the replace sheet uses
// them.

/** Sound kind values used by replacement and list row data-sound-kind. */
export type ReplaceKind = "seq" | "wave" | "strm";

interface ReplacementLoop {
  start: number;
  end: number;
  startSample: number;
}

/**
 * The loop that the sheet offers to change for new audio, in samples of that
 * audio. start and end are what the loop's fields show, also while looping
 * is off.
 */
export interface LoopEdit {
  sampleRate: number;

  /** How many samples the audio has. The loop lies inside them. */
  samples: number;
  looping: boolean;
  start: number;
  end: number;
}

/**
 * The loop set in the sheet: false plays the audio once. Otherwise the audio
 * loops from start to end, in samples, and what follows end isn't stored.
 */
export type LoopChoice = false | { start: number; end: number };

/**
 * What a file holds, as far as its header tells. Times are in seconds. The
 * loop's startSample counts samples at the file's own rate.
 */
export interface ReplaceFacts {
  /** File name, or "In the archive" for an embedded file. */
  file: string;

  /** The file format, like "WAV" or "BRSTM". null when unknown. */
  format: string | null;

  /**
   * The sample encoding, like "DSP-ADPCM". null when unknown or for a WAV file.
   */
  codec: string | null;
  channels: number | null;
  sampleRate: number | null;
  seconds: number | null;
  loop: ReplacementLoop | null;

  /** Sequence file size in bytes. null when unavailable. */
  size: number | null;

  /** MIDI track count. null for other files or when unavailable. */
  tracks: number | null;

  /** Whether the current audio's stream file is missing. */
  missing?: boolean;

  /**
   * How many regions a 3DS, Wii U or Switch stream file has. The game jumps
   * between these parts of the audio. The checks say when replacing drops
   * them.
   */
  regions?: number;
}

/** One consequence of replacement that the sheet must show. */
export interface ReplaceCheck {
  tone: "ok" | "warn";
  text: string;
}

/** One option of a select in Details, like an encoding. */
export interface ReplaceOption {
  value: string;
  label: string;
}

/** Shared stream file and the other sounds that play it. */
export interface ReplaceShared {
  storedPath: string | null;
  fileName: string | null;

  /**
   * Where the sound's own file would go. null for DS streams because they are
   * stored in the archive.
   */
  ownPath: string | null;

  /** Whether the game supports a separate stream file for this sound. */
  canSplit: boolean;

  /** Up to 20 of the other sounds. otherCount counts all of them. */
  others: { soundId: number; name: string }[];
  otherCount: number;
}

/**
 * desktop.planReplace: what replacing would do. blocked says why it can't, in
 * one sentence.
 */
export interface ReplacePlan {
  soundId: number;
  name: string;
  kind: ReplaceKind | null;
  path: string;
  fileName: string;
  format: string | null;
  current: ReplaceFacts | null;
  replacement: ReplaceFacts | null;
  shared: ReplaceShared | null;

  /**
   * The family's encodings, the original's first. Empty when the file is used
   * as it is.
   */
  encodings: ReplaceOption[];
  encoding: string | null;

  /** Whether the proposed encoding matches the original file's encoding. */
  encodingFromOriginal?: boolean;

  /**
   * The loop to start the sheet's loop fields with. null for a file whose
   * loop can't be set: a platform's own file goes in as it is.
   */
  loopEdit: LoopEdit | null;
  checks: ReplaceCheck[];
  blocked: string | null;
  revision: number;

  /**
   * Where the sound's audio is stored now, like "strm/n_Circuit32_n.brstm".
   * null when it's in the archive.
   */
  storedPath: string | null;

  /**
   * The token that plays the new audio before it's applied
   * (selection.eventPreview with sound id -1). null when it can't be heard,
   * like for notes.
   */
  audition: string | null;

  /**
   * What new audio does with the stream's regions. null when there are no
   * regions to keep, and when the new file is a stream file. A stream file
   * brings its own regions.
   */
  regions?: RegionChoices | null;
}

interface ReplacementChoice {
  value: string;
  label: string;
  consequence: string;
}

/**
 * The choices for a stream's regions: keep them at the same times, scale them
 * to the new length or drop them. count is how many regions the stream has.
 */
export interface RegionChoices {
  count: number;
  choices: ReplacementChoice[];

  /** Keep region times if the audio lasts long enough. Otherwise scale them. */
  default: string;
}

/** The choices of the sheet that desktop.applyReplace gets. */
export interface ReplaceChoices {
  /** Give the stream its own file instead of changing the shared file. */
  only?: boolean;
  encoding?: string | null;

  /** Leave it out for a file whose loop can't be set. It keeps its own. */
  loop?: LoopChoice;

  /** One of RegionChoices' values. null for its default. */
  regions?: string | null;
}

/**
 * desktop.applyReplace's answer. ownPath is the stream file that the sound
 * now has to itself. ownPath is "" when that file is stored in the archive
 * (DS), and null when the sound didn't get a file of its own.
 */
export type ReplaceResult =
  | {
      replaced: boolean;
      editRevision: number;
      dirty: boolean;
      ownPath: string | null;
      error?: undefined;
    }
  | { error: string; details?: string };

/** Replacement undo result with the new revision or a user-facing error. */
export type ReplaceUndo =
  | {
      undone: true;
      editRevision: number;
      error?: undefined;
    }
  | { error: string };
