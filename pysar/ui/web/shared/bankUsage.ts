/** A program key's note count and observed velocity range. */
export interface BankKeyUse {
  key: number;
  velocities: [number, number];
  notes: number;
}

/**
 * The sounds that play a program and their known keys. The complete flag is
 * false when sequence code leaves some note keys unknown. In that case the
 * program may also play keys absent from this list.
 */
export interface BankProgramUse {
  sounds: string[];
  keys: BankKeyUse[];
  complete: boolean;
}

/**
 * Sequence usage of a bank, indexed by program number.
 *
 * The complete flag is false if a sequence could not be read or chooses an
 * unknown program. Programs and keys absent from the result may still play.
 *
 * The uncertain list names sounds whose notes choose an unknown bank, such as a
 * bank selected by the game. Those sounds may use this bank even when complete
 * is true.
 */
export interface BankUsage {
  programs: Record<string, BankProgramUse>;
  complete: boolean;
  uncertain: string[];
}
