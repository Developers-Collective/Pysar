/**
 * One pass of a sequence sound for the Details overview.
 *
 * A pass runs to the loop end or otherwise the sound's end. Tempo and track
 * analysis stops after 10 minutes of music or 2 seconds of host work. The cut
 * field records where analysis stopped. The seconds and loop fields still
 * describe the full pass.
 */
export interface SequenceOverview {
  /**
   * Pass length in seconds as shown by the player bar. Null means unknown and 0
   * means silent.
   *
   * The loop bounds are also in seconds. The holds flag means the sound ends
   * with notes that continue until the game stops them. The loop then describes
   * those waves' shared loop if they have one.
   */
  seconds: number | null;
  loop: { start: number; end: number } | null;
  holds: boolean;

  /** Seconds where a too-long pass stopped. null for a complete pass. */
  cut?: number | null;

  /**
   * Tempo changes in seconds, the first at 0. Changes close together are
   * merged.
   */
  tempo: { at: number; bpm: number }[];

  /** Empty for a silent sound. */
  tracks: SequenceTrackOverview[];
}

/** A track's note range and audible spans during one sequence pass. */
export interface SequenceTrackOverview {
  /** 0-15. */
  track: number;

  /** A tie that continues on another key counts once. */
  notes: number;

  /** MIDI keys (60 is middle C). null when the track plays no notes. */
  lowKey: number | null;
  highKey: number | null;

  /**
   * Programs in first-played order.
   *
   * The label describes the bank instrument, such as "Drum set" or "Wave 3".
   * Banks do not name waves so waves use their number. The label "No
   * instrument" means the bank lacks that program. An empty bank slot has null
   * bank and label values.
   *
   * The stored field gives the file's instrument kind when the label differs. A
   * DS key split with one range can have stored "Key split" and label "Wave 3".
   */
  programs: SequenceProgram[];

  /**
   * [start, end] seconds when the track sounds, merged to at most 64 spans by
   * closing the shortest gaps.
   */
  spans: [number, number][];

  /** Rough average loudness 0..1 (velocity times volume), for drawing. */
  level: number;
}

/**
 * Every note of one pass tied to its MML line, for the editor's score.
 *
 * Same pass as SequenceOverview. Times are seconds from its start.
 */
export interface SequenceScore {
  /** Same meaning as in SequenceOverview. */
  seconds: number | null;
  loop: { start: number; end: number } | null;
  holds: boolean;
  cut: number | null;

  /**
   * Ticks per quarter note. The tempo map begins at 0 and contains at most 4096
   * entries. Dense tempo ramps are thinned.
   */
  timebase: number;
  tempo: SequenceTempo[];

  /** programs as in SequenceTrackOverview. */
  tracks: { track: number; programs: SequenceProgram[] }[];

  /**
   * Audible notes in time order. Each line is the 1-based MML line of the note
   * command in the requested source.
   *
   * The end is the note's release time or the one-shot wave's end. Held notes
   * and notes sounding at the loop end use the pass end. Ties and monophonic
   * legato give one note per command. Each ends when the next starts. Velocity
   * is 0 through 127. Notes with no instrument and notes on muted tracks are
   * omitted.
   */
  notes: SequenceScoreNote[];

  /**
   * Flow points in time order. Commands skipped by an _if do not appear.
   *
   * A label mark means playback reached the label's own line. Loop and tempo
   * marks have no name. Jump and call marks name the target and precede its
   * label mark. An opentrack mark identifies the opened track at the open_track
   * command's line. Its name is the start label. Track 0 opens at the pass's
   * start label.
   */
  marks: SequenceScoreMark[];

  /** The first 30 000 control changes in time order. Older hosts omit these. */
  events?: SequenceScoreEvent[];

  /**
   * Each event kind's dialect command and numeric range. For example:
   * `{ command: "volume", min: 0, max: 127 }`. Tempo ranges from 1 to 1023.
   * The DS maximum is 32767.
   */
  eventKinds?: Record<string, SequenceEventKind>;

  /**
   * True if notes or events exceeded 30 000 or marks exceeded 10 000. Entries
   * beyond those limits are omitted.
   */
  truncated: boolean;
}

/**
 * One executed command that changes a track or player control.
 *
 * The kind is the SDK command name, such as "volume" or "bank_select". The prg
 * command uses "program". Only commands from the platform's dialect appear. The
 * line is the 1-based line in the requested MML source.
 *
 * The value is the written number or a range [low, high] for _r or a variable
 * [variable] for _v. The played field gives the value used during playback. The
 * text includes the line's code and suffixes.
 *
 * The editable flag requires a plain numeric value with no _if, _r, _v or
 * expression. The ramp gives the change's length in ticks for _t and is absent
 * for an instant change. Commands skipped by _if do not appear.
 */
export interface SequenceScoreEvent {
  track: number;
  tick: number;
  at: number;
  line: number;
  kind: string;
  value: number | number[];
  text: string;
  editable: boolean;
  played?: number;
  ramp?: number;
}

/** An instrument used by a track, with its bank and display label. */
export interface SequenceProgram {
  program: number;
  bank: string | null;
  label: string | null;
  stored?: string;
}

/** A tempo change located by both sequence tick and elapsed seconds. */
export interface SequenceTempo {
  tick: number;
  at: number;
  bpm: number;
}

/**
 * An audible note tied to its MML line. The at and end times are seconds. The
 * tick is the note's start in sequence ticks.
 */
export interface SequenceScoreNote {
  track: number;
  tick: number;
  at: number;
  end: number;
  key: number;
  velocity: number;
  line: number;
}

/** A control-flow point tied to its MML line and elapsed seconds. */
export interface SequenceScoreMark {
  at: number;
  tick: number;
  line: number;
  track: number;
  kind: "label" | "loop_start" | "loop_end" | "jump" | "call" | "tempo" | "opentrack";
  name: string | null;
}

/** The dialect command and numeric range for one score control. */
export interface SequenceEventKind {
  command: string;
  min: number;
  max: number;
}
