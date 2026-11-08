// Host payloads for the sequence inspector and editor (pysar/ui/sequences/).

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
  /** Game-read switch bits of the sound's record. Only JAudio sound tables have them, null elsewhere. */
  gameSwitches?: number | null;
  /** Max value: JAudio2 stores 16 bits, JAudio1 32. */
  maxGameSwitches?: number;
  players: { id: number; name: string }[];
  /** Bank ids per slot. One slot, or up to bankSlots on 3DS and Wii U where tracks pick one with
      bank_select. null is an empty slot. */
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
  /** Tracks the code opens but doesn't reserve. They stay silent in the game. */
  unreservedTracks?: number[];
  /** null when there's none or it can't be read (see status). */
  file: SequenceFile | null;
  /** Labels stored in the file. Sounds can start at these. */
  labels: string[];
  /** Track mask a start at each label would reserve, for labels with an alloc_track. Others reserve track 0 only. */
  labelTracks?: Record<string, number>;
  commandCount: number;
  /** Changes when the stored sequence changes. Stops a stale draft from overwriting newer edits. */
  fingerprint: string | null;
  groups: string[];
  /** unsupported: pysar_core can't read it yet. error says why and the UI shows it calmly. */
  status: 'ready' | 'invalid' | 'unsupported';
  /** Why the sequence is read-only. The editor then shows a bytecode listing
      (pysar/ui/sequences/listings.py). null or absent when editable. */
  readOnly?: string | null;
  error: string | null;
  /** Name of the text format when it isn't "{platform} MML", like "JaiSeq (JAudio2)". */
  dialect?: string;
  /** Why no note is reachable from the start, like a label right before a fin. null when it plays (see SoundRow.empty). */
  empty?: string | null;
  /** SequenceEntryPatch keys safe mode protects, shown locked. Today the start label of an original
      sound that has one. Without this list the host still refuses on apply (SequenceError.protected). */
  protected?: string[];
}

/** Where a sound's reserved tracks come from.

    They come from the alloc_track at the start label, or are track 0 alone without one
    (fromAlloctrack). stored: the archive keeps a copy. Wii, 3DS and Wii U read that copy. The
    DS and Wii betas read the alloc_track. custom: the copy differs from the alloc_track. Only
    other tools produce that. */
export interface SequenceReservedSource {
  label: string | null;
  fromAlloctrack: boolean;
  stored: boolean;
  custom: boolean;
}

/** The sequence file a sound plays. Other sounds can play it from other labels. */
export interface SequenceFile {
  id: number;
  /** Like "RSEQ", "CSEQ", "FSEQ", "SSEQ", or "SSAR" (DS sequence archive). */
  kind: string;
  /** Like ".brseq". */
  extension: string;
  /** Header version like "1.0". null if unreadable. */
  version: string | null;
  size: number;
  /** Sounds that play this file, including this one, with their start labels.
      Capped at a few hundred. soundCount has the real total. */
  sounds: { soundId: number; name: string; label: string | null }[];
  /** Total including this one, when sounds is capped. */
  soundCount?: number;
}

/** One pass of a sequence sound for the inspector (pysar/ui/sequences/sequence_overview.py).

    A pass runs from the start to the loop end, or to the end. Past 10 minutes of song or 2 s of
    host work, tempo and tracks stop there (cut). seconds and loop still give the full length. */
export interface SequenceOverview {
  /** Pass length as the player bar shows it. null when unknown, 0 for a silent sound.

      loop is in seconds. holds: the sound ends holding notes until the game stops it. loop is then
      the held waves' shared loop, if any. */
  seconds: number | null;
  loop: { start: number; end: number } | null;
  holds: boolean;
  /** Seconds where a too-long pass stopped. null for a complete pass. */
  cut?: number | null;
  /** Tempo changes in seconds, the first at 0. Changes close together are merged. */
  tempo: { at: number; bpm: number }[];
  /** Empty for a silent sound. */
  tracks: SequenceTrackOverview[];
}

export interface SequenceTrackOverview {
  /** 0-15. */
  track: number;
  /** A tie that continues on another key counts once. */
  notes: number;
  /** MIDI keys (60 is middle C). null when the track plays no notes. */
  lowKey: number | null;
  highKey: number | null;
  /** Programs in first-played order.

      label is the bank's instrument kind ("Drum set", "Key split", "PSG", "Wave 3"...). Banks don't
      name waves. A wave shows by its number. "No instrument" means the bank lacks the program. bank
      and label are null for an empty bank slot. stored is the file's kind when label differs, like
      "Key split" for a DS key split with one range that plays as "Wave 3". */
  programs: { program: number; bank: string | null; label: string | null; stored?: string }[];
  /** [start, end] seconds when the track sounds, merged to at most 64 spans by closing the shortest gaps. */
  spans: [number, number][];
  /** Rough average loudness 0..1 (velocity times volume), for drawing. */
  level: number;
}

/** Every note of one pass tied to its MML line, for the editor's score (pysar/ui/sequences/sequence_score.py).

    Same pass as SequenceOverview. Times are seconds from its start. */
export interface SequenceScore {
  /** Same meaning as in SequenceOverview. */
  seconds: number | null; loop: { start: number; end: number } | null; holds: boolean; cut: number | null;
  /** timebase is ticks per quarter note. tempo is the map, first entry at 0. At most 4096 entries:
      dense ramps get thinned. */
  timebase: number; tempo: { tick: number; at: number; bpm: number }[];
  /** programs as in SequenceTrackOverview. */
  tracks: { track: number; programs: { program: number; bank: string | null; label: string | null; stored?: string }[] }[];
  /** Audible notes in time order. line is the 1-based MML line of the note command in the text the
      score was requested for.

      end is the release, else the one-shot wave's end, else the pass end (held notes and notes
      sounding at the loop end). Ties and monophonic legato give one note per command, each ending
      where the next starts. velocity is 0-127. Notes without an instrument or on a muted track
      are left out. */
  notes: { track: number; tick: number; at: number; end: number; key: number; velocity: number; line: number }[];
  /** Flow points on the timeline, in time order. Commands skipped by an _if don't appear.

      label: the player reached a label (at its own line). loop_start, loop_end, tempo: name is null.
      jump, call: name is the target, and a label mark follows. opentrack: track is the opened track,
      at the open_track's line, named by its start label. Track 0 opens at the pass's start label. */
  marks: { at: number; tick: number; line: number; track: number; kind: "label" | "loop_start" | "loop_end" | "jump" | "call" | "tempo" | "opentrack"; name: string | null }[];
  /** Control changes in time order, the first 30,000. Absent from older hosts. */
  events?: SequenceScoreEvent[];
  /** Per event kind, the dialect's command and value range, like { command: "volume", min: 0, max: 127 }.
      Tempo is 1-1023 (DS up to 32767). */
  eventKinds?: Record<string, { command: string; min: number; max: number }>;
  /** Set when notes past 30,000, marks past 10,000 or events past 30,000 were dropped. */
  truncated: boolean;
}

/** One run of a command that sets a track or player control (pysar/ui/sequences/sequence_score.py).

    kind is the SDK command name ("volume", "pan", "tempo", "pitch_bend", "bank_select"...), except
    "program" for prg. Only the platform dialect's kinds appear. line works like a note's.
    value is as written: a number, [low, high] for _r, or [variable] for _v. played is then the
    value the player used. text is the line's code including suffixes. editable means the value is
    a plain number on the line with no _if, _r, _v or expression. ramp is the change's length in
    ticks for _t, absent when instant. Commands skipped by an _if don't appear. */
export interface SequenceScoreEvent {
  track: number; tick: number; at: number; line: number; kind: string; value: number | number[]; text: string;
  editable: boolean; played?: number; ramp?: number;
}

export interface SequenceFlowEdge {
  /** targetLine is the target label's line if it has one. */
  line: number; targetLine: number;
  /** The target's label, or "Line n". */
  target: string;
  kind: 'jump' | 'call' | 'track' | 'loop'; conditional: boolean; track?: number;
}

/** A label of the text. A local label's symbol includes its parent, like "SEQ_MAIN::_loop". */
export interface SequenceFlowLabel {
  name: string; symbol: string; line: number;
  /** Stored in the file. Sounds can start at it. */
  public: boolean;
  /** Reached from the label the editor shows. */
  included: boolean;
  kind: 'entry' | 'call' | 'track' | 'branch' | 'label'; track?: number;
}

/** Control flow from a label: line ranges that run, every label and every branch.

    regions holds [first, last] line pairs. It's empty when the label doesn't exist. */
export interface SequenceFlow {
  entryLine: number; regions: [number, number][]; labels: SequenceFlowLabel[];
  edges: SequenceFlowEdge[]; commandCount: number; totalCommands: number;
}

export interface SequenceSoundReference { symbol: string; soundId: number; name: string; playerId: number }

/** The platform's MML vocabulary, for completion and hints. */
export interface SequenceVocabulary {
  /** arguments lists the command's own, then the suffixes'. */
  commands: { name: string; arguments: string[]; suffixes: string[] }[];
  note: { arguments: string[]; suffixes: string[] };
  /** Alias to command name. */
  aliases: Record<string, string>;
  /** Named numbers like TRACK_1. */
  constants: Record<string, number>;
  /** JaiSeq only (pysar/ui/sequences/jaiseq_editing.py). flow lists control-flow commands to
      highlight like SEQ jumps. options are trailing words like "voice 2" or "tie". */
  flow?: string[];
  options?: string[];
}

export interface SequenceSource {
  details: SequenceDetails; source: string; entryLabel: string; flow: SequenceFlow | null;
  soundReferences?: SequenceSoundReference[];
  /** Like "Wii MML", or "JaiSeq listing" when read-only. */
  dialect: string;
  vocabulary?: SequenceVocabulary;
  /** Same as details.readOnly. source is then a listing that can't be parsed back, checked or applied. */
  readOnly?: string;
}

/** Columns are 1-based. endColumn is exclusive. */
export interface SequenceDiagnostic { line: number; column?: number; endColumn?: number; message: string; severity: 'error' | 'warning' }
export interface SequenceValidation {
  valid: boolean; diagnostics: SequenceDiagnostic[];
  labels: { name: string; line: number; public: boolean }[]; commandCount: number;
  flow?: SequenceFlow | null;
  /** The host runs one check per sound at a time and skips a queued one when a newer arrives.
      A superseded answer says nothing about the text. Ignore it. */
  superseded?: boolean;
}

/** A refused edit. protected means Safe Mode refused it. */
export interface SequenceError { error: string; protected?: boolean }

/** focusLabel is where prepareSequencePreview plays from, defaulting to entryLabel.
    A "scope::name" symbol matches by its name. */
export interface SequenceApplyRequest { source: string; fingerprint: string; entryLabel: string; focusLabel?: string }
/** The editor keyboard. The host mixes its notes over the playing sound (pysar/ui/playback/keyboard.py). */
export interface KeyboardRequest { focusLabel?: string }
/** What the keyboard can play at a label.

    soundId is the sound that starts there, or the editor's. banks lists each bank's audible programs.
    tracks gives each track's starting bank and program. programs, bankId and bankName describe bank. */
export interface KeyboardBank {
  soundId: number; banks: { index: number; name: string; programs: number[] }[]; bank: number; defaultProgram: number;
  tracks: { track: number; bank: number; program: number }[];
  programs: number[]; bankId: number; bankName: string;
}
export type KeyboardResult = KeyboardBank | { error: string };
/** voice identifies the note until releaseKeyboardNote. bank is an index into the sound's banks. */
export interface KeyboardNoteRequest { voice: string; bank: number; program: number; key: number; velocity: number }
/** silent: no instrument covers the key. */
export type KeyboardNoteResult = { playing: true } | { silent: true } | { error: string };
export type SequenceApplyResult = (SequenceSource & { changed: boolean; dirty: boolean; editRevision: number }) | SequenceError;
export type SequenceEntryPatch = Partial<Record<'volume' | 'priority' | 'playerId' | 'channelPriority', number>> & {
  releasePriorityFix?: boolean;
  /** Only when SequenceDetails.gameSwitches isn't null. */
  gameSwitches?: number;
  bankIds?: (number | null)[];
  /** New start label. Also reserves the tracks of the alloc_track there. */
  entryLabel?: string;
};
export type SequenceEditResult = { details: SequenceDetails; changed: boolean; dirty: boolean; editRevision: number } | SequenceError;
