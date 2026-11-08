// Parsing and stepping for the inspector's number fields (WaveFields.tsx's Row): note names for
// keys, coarse steps and dragging a label to scrub the value.

/** Steps an arrow key moves by with Shift. Page Up and Page Down move as far. */
export const COARSE = 10;
/** Pointer travel in pixels per step while scrubbing a label */
export const SCRUB_PIXELS = 4;

const LETTERS: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NOTE = /^([a-g])([#♯b♭]?)(-?\d+)$/i;

/** A key from 0-127 typed as a whole number or a note name like C4 or F#3. C4 is 60. null for
    anything else, also numbers outside 0-127 or with decimals. */
export function parseKey(text: string): number | null {
  const trimmed = text.trim().replace(/−/g, "-").replace(/\s+/g, "");
  if (!trimmed) return null;
  const number = Number(trimmed);
  if (Number.isFinite(number)) return Number.isInteger(number) && number >= 0 && number <= 127 ? number : null;
  const match = NOTE.exec(trimmed);
  if (!match) return null;
  const [, letter, accidental, octave] = match;
  const shift = accidental === "#" || accidental === "♯" ? 1 : accidental ? -1 : 0;
  const key = (Number(octave) + 1) * 12 + LETTERS[letter!.toLowerCase()]! + shift;
  return key >= 0 && key <= 127 ? key : null;
}

export interface Stepping { min?: number; max?: number; step?: number; kind?: "int" | "float" | "bool" }

/** Decimal places of a step, like 2 for 0.01 */
const places = (step: number) => {
  const text = String(step);
  return text.includes(".") ? text.length - text.indexOf(".") - 1 : 0;
};

/** The field text for value moved by steps, kept in range and on the step's decimals */
export function stepped(value: number, steps: number, { min = 0, max = 127, step, kind = "int" }: Stepping): string {
  const size = step ?? (kind === "float" ? 0.01 : 1);
  const next = Math.min(max, Math.max(min, value + steps * size));
  const digits = places(size);
  return String(digits ? Number(next.toFixed(digits)) : Math.round(next));
}

/** Steps a scrub of dx pixels moves by, coarse with Shift */
export const scrubSteps = (dx: number, coarse: boolean) => Math.trunc(dx / SCRUB_PIXELS) * (coarse ? COARSE : 1);

/** Whole semitones and the cents left of a tune typed as semitones and cents, like 7.25 and 0
    as 7 and 25. null when either isn't a number. */
export function splitTune(semitones: number | null, cents: number | null): { semitones: number; cents: number } | null {
  if (semitones === null || cents === null) return null;
  const total = semitones * 100 + cents;
  const whole = Math.round(total / 100);
  return { semitones: whole, cents: Math.round((total - whole * 100) * 10) / 10 };
}
