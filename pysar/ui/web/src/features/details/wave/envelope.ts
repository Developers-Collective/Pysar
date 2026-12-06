// The sound library's ADSR envelope, ported from pysar_core/sounds/envelope.py.
// The graph's layout is in envelopeLayout.ts.
//
// All five parameters run 0-127 where higher is faster and 127 is instant.
// Levels are in 0.1 dB steps from -90.4 dB (silence) to 0 dB. The attack
// multiplies the level by a factor every millisecond. Hold stays at 0 dB. Decay
// falls a fixed number of steps per ms down to the sustain level. Release falls
// the same way after the game stops the sound.

/** The five stored values of an envelope, each 0 to 127. */
export interface Envelope {
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
}

const MAX = 127;

// Silence and the level where an attack counts as done (ATTACK_DONE). Both
// are in 0.1 dB steps.
export const SILENCE = -904;
const ATTACK_DONE = -1 / 32;

// The fastest attacks (127 down to this) use their own table.
const FIRST_TABLE_ATTACK = 109;
const FASTEST_ATTACK_STEPS = [0, 1, 5, 14, 26, 38, 51, 63, 73, 84, 92, 100, 109, 116, 123, 127, 132, 137, 143];
const LOWEST_SUSTAIN_LEVELS: Record<number, number> = { 0: -723, 1: -722 };

const clamp = (value: number) => Math.min(MAX, Math.max(0, Math.round(value)));

/** Return the attack's level multiplier per envelope millisecond. */
export function attackFactor(attack: number): number {
  const value = clamp(attack);
  const steps = value < FIRST_TABLE_ATTACK ? 255 - value : FASTEST_ATTACK_STEPS[MAX - value]!;
  return (steps / 256) ** (1 / 5);
}

/** Approximate envelope milliseconds from silence to full volume. */
export function attackMilliseconds(attack: number): number {
  const factor = attackFactor(attack);
  return factor === 0 ? 0 : Math.log(ATTACK_DONE / SILENCE) / Math.log(factor);
}

export function holdMilliseconds(hold: number): number {
  const steps = clamp(hold) + 1;
  return Math.floor((steps * steps) / 4);
}

/** Return decay or release loss in 0.1 dB steps per envelope millisecond. */
function fallRate(value: number): number {
  const rate = clamp(value);
  if (rate === MAX) {
    return 65535;
  }

  if (rate === MAX - 1) {
    return 120 / 5;
  }

  if (rate < 50) {
    return (2 * rate + 1) / 128 / 5;
  }

  return 60 / (MAX - 1 - rate) / 5;
}

/** The level that a sustain value holds, in 0.1 dB steps. 0 is full volume. */
export function sustainLevel(sustain: number): number {
  const value = clamp(sustain);
  return LOWEST_SUSTAIN_LEVELS[value] ?? Math.floor(400 * Math.log10(value / MAX) + 0.5);
}

export function decayMilliseconds(decay: number, sustain: number): number {
  return -sustainLevel(sustain) / fallRate(decay);
}

export function releaseMilliseconds(release: number, sustain: number): number {
  return (sustainLevel(sustain) - SILENCE) / fallRate(release);
}

/** Format a fixed number of decimal places using the fields' en-US locale. */
const decimal = (value: number, digits: number) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

/** Format milliseconds as "Instant", "46 ms" or "1.9 s". */
export function formatMilliseconds(ms: number): string {
  if (ms < 0.5) {
    return "Instant";
  }

  if (ms < 1000) {
    return `${Math.round(ms)}\u00a0ms`;
  }

  return `${decimal(ms / 1000, ms < 10000 ? 1 : 0)}\u00a0s`;
}

/** Format a stored sustain value as a level in dB, like "0 dB". */
export function formatSustain(sustain: number): string {
  const level = sustainLevel(sustain);
  return level === 0 ? "0\u00a0dB" : `\u2212${decimal(-level / 10, 1)}\u00a0dB`;
}

/** True when the sustain is full volume. Hold and decay have no effect then. */
export const fullSustain = (sustain: number) => sustainLevel(sustain) >= 0;
