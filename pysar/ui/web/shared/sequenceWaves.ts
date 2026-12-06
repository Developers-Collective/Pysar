import type { BankWave } from "./banks";

/** One wave that a sequence sound's notes reach. */
export interface SequenceWave extends BankWave {
  /** The name and the archive index of the bank whose region plays the wave. */
  bank: string;
  bankIndex: number;

  /** The number of the program that plays the wave. */
  program: number;

  /**
   * How many other programs and wave sounds play the wave too. Other
   * sequences that play the same program aren't counted.
   */
  others: number;
}

/** A sequence sound's waves at one edit revision, or why they can't be read. */
export type SequenceWaves =
  | {
      editRevision: number;

      /**
       * False when Pysar can't follow all of the sound's notes. The sound may
       * then play more waves than these.
       */
      complete: boolean;
      waves: SequenceWave[];
    }
  | { error: string; details?: string };
