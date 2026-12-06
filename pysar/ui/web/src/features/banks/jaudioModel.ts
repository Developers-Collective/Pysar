// Unit conversions and formatting for JAudio oscillators and effects.
// Oscillator tables store raw ticks and 16-bit levels while inputs snap to the
// nearest representable value.

import type { JAudioOscillator } from "../../../shared/banks";
import { clamp } from "../../core/common";

const TICKS_PER_SECOND = 600;
const LEVEL_ONE = 32768;

// Maximum tick time or level held by a JAudio oscillator table point.
export const FULL = 0x7fff;

const S16 = [-0x8000, FULL] as const;

export const LOOP = 13;
export const HOLD = 14;
export const STOP = 15;
export const VOLUME = 0;
export const PITCH = 1;
export const PAN = 2;
export const TARGETS = ["Volume", "Pitch", "Pan", "Effect mix", "Dolby", "Vibrato depth", "Tremolo depth"];

export const round = (value: number, places: number) => String(Number(value.toFixed(places)));

/**
 * Parse the number in typed text, accepting a typographic minus sign too.
 * Return null when the text isn't a number.
 */
export function parsed(text: string): number | null {
  const trimmed = text.trim().replace(/−/g, "-");
  const value = Number(trimmed);
  return trimmed && Number.isFinite(value) ? value : null;
}

/** A number as the 32-bit float a bank stores. null for ones it can't hold. */
export function float32(value: number | null): number | null {
  if (value === null) {
    return null;
  }

  const stored = Math.fround(value);
  return Number.isFinite(stored) ? stored : null;
}

/**
 * How many milliseconds one tick takes in a table that runs at rate. null
 * when the table doesn't run.
 */
export const tickMilliseconds = (rate: number) => (rate > 0 ? 1000 / (TICKS_PER_SECOND * rate) : null);

/** Format point time in milliseconds, or ticks when the table is stopped. */
export function timeText(ticks: number, rate: number): string {
  const each = tickMilliseconds(rate);
  return each === null ? String(ticks) : round(ticks * each, 1);
}

/**
 * The ticks nearest a typed time. The text is in milliseconds, or in ticks
 * for a table that doesn't run. Return null for a negative or invalid time.
 */
export function timeTicks(text: string, rate: number): number | null {
  const value = parsed(text);
  if (value === null || value < 0) {
    return null;
  }

  const each = tickMilliseconds(rate);
  return clamp(Math.round(each === null ? value : value / each), 0, FULL);
}

/** Format a point's level as a percentage, like "100" for 32767. */
export const levelText = (value: number) => round((value / LEVEL_ONE) * 100, 1);

/** Convert a typed percentage to a stored level, or null for invalid text. */
export function levelValue(text: string): number | null {
  const value = parsed(text);
  return value === null ? null : clamp(Math.round((value / 100) * LEVEL_ONE), S16[0], S16[1]);
}

/**
 * A short name for an oscillator by what it moves and whether its table loops,
 * like "Vibrato".
 */
export function oscillatorKind(oscillator: JAudioOscillator): string {
  const loops = oscillator.attack?.end.mode === LOOP;
  if (oscillator.target === VOLUME) {
    return loops ? "Tremolo" : "Envelope";
  }

  if (oscillator.target === PITCH) {
    return loops ? "Vibrato" : "Pitch envelope";
  }

  return TARGETS[oscillator.target] ?? `Target ${oscillator.target}`;
}

const percent = (value: number) => `${round(value * 100, 1)}%`;
const cents = (ratio: number) => (ratio > 0 ? `${Math.round(1200 * Math.log2(ratio))}` : "−∞");

/**
 * Format the range of a random effect in the target's units, like "70% to
 * 100%" for volume.
 */
export function randomSpan(target: number, base: number, range: number): string {
  const low = base - Math.abs(range);
  const high = base + Math.abs(range);
  if (target === PITCH) {
    return `${cents(low)} to ${cents(high)} cents`;
  }

  if (target === PAN) {
    return `${round(low - 0.5, 2)} to ${round(high - 0.5, 2)}`;
  }

  if (target === VOLUME) {
    return `${percent(low)} to ${percent(high)}`;
  }

  return `${round(low, 3)} to ${round(high, 3)}`;
}
