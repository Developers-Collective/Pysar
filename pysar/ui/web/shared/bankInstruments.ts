/**
 * Stored envelope stages, each from 0 to 127.
 *
 * Higher attack, decay and release values are faster. Higher hold values last
 * longer and higher sustain values are louder.
 */
export interface BankEnvelope {
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
}

/**
 * A stored point of a JAudio oscillator table.
 */
export interface JAudioPoint {
  mode: number;
  time: number;
  value: number;
}

/** Oscillator curve points and the final loop, hold or stop instruction. */
export interface JAudioTable {
  points: JAudioPoint[];
  end: JAudioPoint;
}

/**
 * Targets of JAudio oscillators and effects.
 */
export type JAudioTarget = number;

/**
 * A JAudio instrument oscillator. Its output is the (table's level * width + vertex).
 */
export interface JAudioOscillator {
  target: JAudioTarget;

  /** Speed multiplier, with 1 corresponding to 600 ticks per second. */
  rate: number;
  width: number;
  vertex: number;
  attack: JAudioTable | null;
  release: JAudioTable | null;
  releaseContinues: boolean;
}

/**
 * A JAudio effect driven by randomness or by a note's velocity or key.
 *
 * A random effect multiplies its target by a random value from base - range to
 * base + range on each note. For pan the value minus 0.5 is added instead.
 *
 * A sense effect uses velocity when source is 1 or key when source is 2. The
 * multiplier runs from start at input 0 to end at input 127. An interior pivot
 * sets the multiplier to 1 at that input.
 */
export type JAudioEffect =
  | {
      kind: "random";
      target: JAudioTarget;
      base: number;
      range: number;
    }
  | {
      kind: "sense";
      target: JAudioTarget;
      source: number;
      pivot: number;
      start: number;
      end: number;
    };

/**
 * A JAudio program's oscillators and effects. Drum sets keep each key's effects
 * in BankRegion.effects instead.
 */
export interface JAudioInstrument {
  oscillators: JAudioOscillator[];
  effects: JAudioEffect[];

  /**
   * The maximum numbers of oscillators and effects the program stores. Null
   * means no limit on that effect kind. The optionalTables flag permits missing
   * attack or release tables in version 0 banks.
   */
  limits: JAudioLimits;

  /**
   * Explanation of settings shared across instrument regions or across all
   * velocities of one drum key.
   */
  hint: string;
}

/**
 * Changes to a JAudio program's oscillators or effects. Omitted settings keep
 * their stored values.
 *
 * For a drum set the regions field indexes BankProgram.regions. The change
 * updates effects for every velocity of those regions' keys.
 *
 * For an instrument the envelope replaces its volume oscillator. Supplying
 * oscillators without an envelope derives the displayed envelope from those
 * oscillators.
 */
export interface JAudioInstrumentEdit {
  envelope?: BankEnvelope;
  oscillators?: JAudioOscillator[];
  effects?: JAudioEffect[];
  regions?: number[];
}

/** Limits on instrument effects and whether oscillator tables may be absent. */
export interface JAudioLimits {
  oscillators: number;
  random: number | null;
  sense: number | null;
  optionalTables: boolean;
}
