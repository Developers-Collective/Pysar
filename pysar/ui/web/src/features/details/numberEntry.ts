// Parsing and stepping for the number fields of Details (WaveFields.tsx's Row)
// and of the bank's region form: note names for keys, coarse steps, dragging a
// label to scrub the value and tunes in semitones and cents.

/**
 * How many steps an arrow key moves with Shift held. Page Up and Page Down
 * move as many.
 */
export const COARSE = 10;

/** Pointer travel in pixels per step while scrubbing a label. */
export const SCRUB_PIXELS = 4;

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NOTE = /^([a-g])([#♯b♭]?)(-?\d+)$/i;

/**
 * Read a MIDI key from 0-127, typed as a whole number or as a note name like
 * C4 or F#3. C4 is 60.
 *
 * Anything else gives null. So do numbers outside 0-127 and numbers with
 * decimals.
 */
export function parseKey(text: string): number | null {
  const trimmed = text.trim().replace(/−/g, "-").replace(/\s+/g, "");
  if (!trimmed) {
    return null;
  }

  const number = Number(trimmed);
  if (Number.isFinite(number)) {
    return Number.isInteger(number) && number >= 0 && number <= 127 ? number : null;
  }

  const match = NOTE.exec(trimmed);
  if (!match) {
    return null;
  }

  const [, letter, accidental, octave] = match;
  const shift = accidental === "#" || accidental === "♯" ? 1 : accidental ? -1 : 0;
  const key = (Number(octave) + 1) * 12 + LETTERS[letter!.toLowerCase()]! + shift;
  return key >= 0 && key <= 127 ? key : null;
}

/**
 * A number field's range and step size, for stepped(). The range defaults to
 * 0-127. Without a step, an int field moves by 1 and a float field by 0.01.
 */
export interface Stepping {
  min?: number;
  max?: number;
  step?: number;
  kind?: "int" | "float" | "bool";
}

/** Count decimal places in a step, like 2 for 0.01. */
const places = (step: number) => {
  const text = String(step);
  return text.includes(".") ? text.length - text.indexOf(".") - 1 : 0;
};

/**
 * Move value by a number of steps and return the field's new text, like
 * "0.51". The result stays within min and max. It is rounded to the decimal
 * places of the step.
 */
export function stepped(value: number, steps: number, { min = 0, max = 127, step, kind = "int" }: Stepping): string {
  const size = step ?? (kind === "float" ? 0.01 : 1);
  const next = Math.min(max, Math.max(min, value + steps * size));
  const digits = places(size);
  return String(digits ? Number(next.toFixed(digits)) : Math.round(next));
}

/**
 * How many steps a scrub of dx pixels moves. Pass coarse while Shift is held.
 */
export const scrubSteps = (dx: number, coarse: boolean) => Math.trunc(dx / SCRUB_PIXELS) * (coarse ? COARSE : 1);

/**
 * Split a tune into whole semitones and the cents left over. A tune typed as
 * 7.25 semitones and 0 cents becomes 7 semitones and 25 cents.
 *
 * The semitones round to the nearest whole. The cents can then be negative:
 * 7.6 and 0 become 8 and -40. The result is null when either input is null.
 */
export function splitTune(semitones: number | null, cents: number | null): { semitones: number; cents: number } | null {
  if (semitones === null || cents === null) {
    return null;
  }

  const total = semitones * 100 + cents;
  const whole = Math.round(total / 100);
  return { semitones: whole, cents: Math.round((total - whole * 100) * 10) / 10 };
}
