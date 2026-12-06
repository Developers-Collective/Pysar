/** A sequence sound's stored settings. */
export interface SequenceDetails {
  soundId: number;
  name: string;

  /** "DS", "Wii", "3DS" or "Wii U". Also picks the MML dialect. */
  platform: string;
  volume: number;
  priority: number;

  /** 127, or 255 on JAudio. */
  maxPriority?: number;

  /** -1 for none. */
  playerId: number;
  channelPriority: number;

  /** null where the platform doesn't store it (DS). */
  releasePriorityFix: boolean | null;

  /**
   * Game-read switch bits of the sound's record. Only JAudio sound tables have
   * them, null elsewhere.
   */
  gameSwitches?: number | null;

  /** Max value: JAudio2 stores 16 bits, JAudio1 32. */
  maxGameSwitches?: number;
  players: { id: number; name: string }[];

  /**
   * Bank IDs by slot. Most platforms use one slot. 3DS and Wii U can use up to
   * bankSlots slots selected by bank_select. Null marks an empty slot.
   */
  bankIds: (number | null)[];
  bankSlots: number;
  banks: { id: number; name: string }[];

  /** null when the start offset has no label. */
  entryLabel: string | null;
  entryOffset: number;

  /** Reserved tracks as a bit mask. */
  allocatedTracks: number;

  /** null when the sequence can't be read. */
  reservedSource?: SequenceReservedSource | null;

  /**
   * Tracks the code opens but doesn't reserve. They stay silent in the game.
   */
  unreservedTracks?: number[];

  /** null when there's none or it can't be read (see status). */
  file: SequenceFile | null;

  /** Labels stored in the file. Sounds can start at these. */
  labels: string[];

  /**
   * Track mask a start at each label would reserve, for labels with an
   * alloc_track. Others reserve track 0 only.
   */
  labelTracks?: Record<string, number>;
  commandCount: number;

  /**
   * Changes when the stored sequence changes. Stops a stale draft from
   * overwriting newer edits.
   */
  fingerprint: string | null;
  groups: string[];

  /**
   * unsupported means pysar_core cannot read the sequence yet. error explains
   * why the sequence cannot be read.
   */
  status: "ready" | "invalid" | "unsupported";

  /**
   * Why the sequence is read-only. The editor then shows a bytecode listing.
   * Null or absent when editable.
   */
  readOnly?: string | null;
  error: string | null;

  /**
   * Name of the text format when it isn't "{platform} MML", like "JaiSeq
   * (JAudio2)".
   */
  dialect?: string;

  /**
   * Why no note is reachable from the start, like a label right before a fin.
   * null when it plays (see SoundRow.empty).
   */
  empty?: string | null;
}

/**
 * Where a sequence sound's reserved tracks come from.
 *
 * The fromAlloctrack flag means the start label has an alloc_track command.
 * Without that command only track 0 is reserved. The stored flag means the
 * archive keeps a copy of the track mask. Wii, 3DS and Wii U games read that
 * copy. DS and Wii beta games read the alloc_track command.
 *
 * The custom flag means the stored copy differs from the command's mask. Other
 * tools can create this difference.
 */
export interface SequenceReservedSource {
  label: string | null;
  fromAlloctrack: boolean;
  stored: boolean;
  custom: boolean;
}

/**
 * The sequence file a sound plays. Other sounds can play it from other labels.
 */
export interface SequenceFile {
  id: number;

  /** Like "RSEQ", "CSEQ", "FSEQ", "SSEQ", or "SSAR" (DS sequence archive). */
  kind: string;

  /** Like ".brseq". */
  extension: string;

  /** Header version like "1.0". null if unreadable. */
  version: string | null;
  size: number;

  /**
   * Sounds that play this file with their start labels, including this sound.
   * The list is capped at a few hundred. soundCount gives the total.
   */
  sounds: SequenceFileSound[];

  /** Total including this one, when sounds is capped. */
  soundCount?: number;
}

/** A branch between MML lines, with its target label and track if known. */
export interface SequenceFlowEdge {
  /** targetLine is the target label's line if it has one. */
  line: number;
  targetLine: number;

  /** The target's label, or "Line n". */
  target: string;
  kind: "jump" | "call" | "track" | "loop";
  conditional: boolean;
  track?: number;
}

/**
 * A label of the text. A local label's symbol includes its parent, like
 * "SEQ_MAIN::_loop".
 */
export interface SequenceFlowLabel {
  name: string;
  symbol: string;
  line: number;

  /** Stored in the file. Sounds can start at it. */
  public: boolean;

  /** Reached from the label the editor shows. */
  included: boolean;
  kind: "entry" | "call" | "track" | "branch" | "label";
  track?: number;
}

/**
 * Control flow from a label: line ranges that run, every label and every
 * branch.
 *
 * regions holds [first, last] line pairs. It's empty when the label doesn't
 * exist.
 */
export interface SequenceFlow {
  entryLine: number;
  regions: [number, number][];
  labels: SequenceFlowLabel[];
  edges: SequenceFlowEdge[];
  commandCount: number;
  totalCommands: number;
}

/** A sound that starts at an MML symbol, with its assigned player. */
export interface SequenceSoundReference {
  symbol: string;
  soundId: number;
  name: string;
  playerId: number;
}

/** The platform's MML vocabulary, for completion and hints. */
export interface SequenceVocabulary {
  /**
   * Each command's argument list includes its own arguments followed by its
   * suffix arguments.
   */
  commands: SequenceCommand[];
  note: { arguments: string[]; suffixes: string[] };

  /** Alias to command name. */
  aliases: Record<string, string>;

  /** Named numbers like TRACK_1. */
  constants: Record<string, number>;

  /**
   * JaiSeq control-flow commands to highlight like sequence jumps. The options
   * list contains trailing words such as "voice 2" or "tie".
   */
  flow?: string[];
  options?: string[];
}

/** Editable MML or a read-only listing with its sound settings and flow. */
export interface SequenceSource {
  details: SequenceDetails;
  source: string;
  entryLabel: string;
  flow: SequenceFlow | null;
  soundReferences?: SequenceSoundReference[];

  /** Like "Wii MML", or "JaiSeq listing" when read-only. */
  dialect: string;
  vocabulary?: SequenceVocabulary;

  /**
   * Same as details.readOnly. source is then a listing that can't be parsed
   * back, checked or applied.
   */
  readOnly?: string;
}

/**
 * An MML error or warning at a source line. Columns are 1-based and endColumn
 * is exclusive.
 */
export interface SequenceDiagnostic {
  line: number;
  column?: number;
  endColumn?: number;
  message: string;
  severity: "error" | "warning";
}

/** Diagnostics and control flow for a checked sequence draft. */
export interface SequenceValidation {
  valid: boolean;
  diagnostics: SequenceDiagnostic[];
  labels: SequenceValidationLabel[];
  commandCount: number;
  flow?: SequenceFlow | null;

  /**
   * The host checks one draft per sound at a time. A newer queued check
   * replaces an older queued check. Ignore a superseded response because it
   * says nothing about the text's validity.
   */
  superseded?: boolean;
}

/** A refused edit. */
export interface SequenceError {
  error: string;
}

/**
 * MML source and the stored fingerprint used to apply or preview a draft.
 *
 * Pass focusLabel to preview from that label instead of entryLabel. A
 * "scope::name" symbol is matched by its name.
 */
export interface SequenceApplyRequest {
  source: string;
  fingerprint: string;
  entryLabel: string;
  focusLabel?: string;
}

/** The applied source and edit state, or the reason for refusal. */
export type SequenceApplyResult =
  | (SequenceSource & {
      changed: boolean;
      dirty: boolean;
      editRevision: number;
    })
  | SequenceError;

/** Changed sequence settings. Omitted fields keep their stored values. */
export type SequenceEntryPatch = Partial<Record<"volume" | "priority" | "playerId" | "channelPriority", number>> & {
  releasePriorityFix?: boolean;

  /** Only when SequenceDetails.gameSwitches isn't null. */
  gameSwitches?: number;
  bankIds?: (number | null)[];

  /** New start label. Also reserves the tracks of the alloc_track there. */
  entryLabel?: string;
};

/** Updated sequence details and edit state, or the reason for refusal. */
export type SequenceEditResult =
  | {
      details: SequenceDetails;
      changed: boolean;
      dirty: boolean;
      editRevision: number;
    }
  | SequenceError;

/** A sound that plays a sequence file, with its start label if named. */
export interface SequenceFileSound {
  soundId: number;
  name: string;
  label: string | null;
}

/** An MML command's arguments and supported suffixes. */
export interface SequenceCommand {
  name: string;
  arguments: string[];
  suffixes: string[];
}

/** An MML label and line, with whether it can be stored in the file. */
export interface SequenceValidationLabel {
  name: string;
  line: number;
  public: boolean;
}

export type {
  KeyboardBank,
  KeyboardBankChoice,
  KeyboardNoteRequest,
  KeyboardNoteResult,
  KeyboardRequest,
  KeyboardResult,
  KeyboardTrack,
} from "./keyboard";
export type {
  SequenceEventKind,
  SequenceOverview,
  SequenceProgram,
  SequenceScore,
  SequenceScoreEvent,
  SequenceScoreMark,
  SequenceScoreNote,
  SequenceTempo,
  SequenceTrackOverview,
} from "./sequenceScore";
