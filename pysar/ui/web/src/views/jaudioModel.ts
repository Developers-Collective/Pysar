// What JAudioInstrument.tsx shows of JAudio oscillators and effects, in readable units. Tables
// keep the ticks and levels the bank stores. Typed values snap to the nearest stored one.

import type { JAudioOscillator } from "../../shared/banks";

const TICKS_PER_SECOND = 600;
const LEVEL_ONE = 32768;
const MAX_TIME = 0x7FFF;
const S16 = [-0x8000, 0x7FFF] as const;
export const LOOP = 13;
export const HOLD = 14;
export const STOP = 15;
export const VOLUME = 0;
export const PITCH = 1;
export const PAN = 2;
export const TARGETS = ["Volume", "Pitch", "Pan", "Effect mix", "Dolby", "Vibrato depth", "Tremolo depth"];

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const round = (value: number, places: number) => String(Number(value.toFixed(places)));

/** A typed number, also with a typographic minus. null when it isn't one. */
export function parsed(text: string): number | null {
  const trimmed = text.trim().replace(/−/g, "-");
  const value = Number(trimmed);
  return trimmed && Number.isFinite(value) ? value : null;
}

/** A number as the 32-bit float a bank stores. null for ones it can't hold. */
export function float32(value: number | null): number | null {
  if (value === null) return null;
  const stored = Math.fround(value);
  return Number.isFinite(stored) ? stored : null;
}

/** Milliseconds a tick of a table at rate takes. null when the table doesn't run. */
export const tickMilliseconds = (rate: number) => rate > 0 ? 1000 / (TICKS_PER_SECOND * rate) : null;

/** A point's time as shown: milliseconds, or ticks for a table that doesn't run */
export function timeText(ticks: number, rate: number): string {
  const each = tickMilliseconds(rate);
  return each === null ? String(ticks) : round(ticks * each, 1);
}

/** The ticks nearest typed milliseconds (or ticks), null for a bad time */
export function timeTicks(text: string, rate: number): number | null {
  const value = parsed(text);
  if (value === null || value < 0) return null;
  const each = tickMilliseconds(rate);
  return clamp(Math.round(each === null ? value : value / each), 0, MAX_TIME);
}

/** A point's level in percent */
export const levelText = (value: number) => round(value / LEVEL_ONE * 100, 1);

/** The stored level nearest a typed percent, null for a bad one */
export function levelValue(text: string): number | null {
  const value = parsed(text);
  return value === null ? null : clamp(Math.round(value / 100 * LEVEL_ONE), S16[0], S16[1]);
}

/** A short name for an oscillator by what it moves and whether its table loops, like Vibrato */
export function oscillatorKind(oscillator: JAudioOscillator): string {
  const loops = oscillator.attack?.end.mode === LOOP;
  if (oscillator.target === VOLUME) return loops ? "Tremolo" : "Envelope";
  if (oscillator.target === PITCH) return loops ? "Vibrato" : "Pitch envelope";
  return TARGETS[oscillator.target] ?? `Target ${oscillator.target}`;
}

const percent = (value: number) => `${round(value * 100, 1)}%`;
const cents = (ratio: number) => ratio > 0 ? `${Math.round(1200 * Math.log2(ratio))}` : "−∞";

/** The values a random effect picks from, in the target's units */
export function randomSpan(target: number, base: number, range: number): string {
  const low = base - Math.abs(range), high = base + Math.abs(range);
  if (target === PITCH) return `${cents(low)} to ${cents(high)} cents`;
  if (target === PAN) return `${round(low - 0.5, 2)} to ${round(high - 0.5, 2)}`;
  if (target === VOLUME) return `${percent(low)} to ${percent(high)}`;
  return `${round(low, 3)} to ${round(high, 3)}`;
}
