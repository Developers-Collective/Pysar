// The sequence keyboard's pure logic: which keys the piano shows, where each
// key sits, and which computer key plays it.

import type { PreviewNoteTrack } from "../../../shared/playback";
import { hasKey } from "./trackColors";

export const noTracks: readonly PreviewNoteTrack[] = [];

/** Inclusive MIDI key range, like { low: 38, high: 96 }. */
export interface KeySpan {
  low: number;
  high: number;
}

/** Return the notes' inclusive MIDI key range, or null for no notes. */
export function keySpan(notes: readonly { key: number }[]): KeySpan | null {
  if (!notes.length) {
    return null;
  }

  let low = notes[0]!.key;
  let high = low;
  for (const { key } of notes) {
    low = Math.min(low, key);
    high = Math.max(high, key);
  }

  return { low, high };
}

/**
 * Whether some keys of span lie outside the piano. The piano's keys run from
 * start for count keys.
 */
export const spanOutside = (span: KeySpan, start: number, count: number): boolean =>
  span.low < start || span.high >= start + count;

/**
 * Whether a key outside the piano sounds right now.
 *
 * mask is the player's hex bitmask of the 128 keys that sound, or "" when none
 * does. The piano's keys run from start for count keys.
 */
export function soundsOutside(mask: string, start: number, count: number): boolean {
  if (!mask) {
    return false;
  }

  for (let note = 0; note < 128; note += 1) {
    if ((note < start || note >= start + count) && hasKey(mask, note)) {
      return true;
    }
  }

  return false;
}

/**
 * The computer keys that play the piano, a semitone apart from the C of the
 * picked octave. The bottom letter row plays the white keys. The row above it
 * plays the black keys.
 */
export const keys = [
  "KeyZ",
  "KeyS",
  "KeyX",
  "KeyD",
  "KeyC",
  "KeyV",
  "KeyG",
  "KeyB",
  "KeyH",
  "KeyN",
  "KeyJ",
  "KeyM",
  "Comma",
  "KeyL",
  "Period",
  "Semicolon",
  "Slash",
];

/** The character on a computer key, like "Z" for KeyZ and "," for Comma. */
export const keyCap = (code: string): string =>
  code.replace("Key", "").replace("Comma", ",").replace("Period", ".").replace("Slash", "/");

export const names = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

export const noteName = (note: number) => `${names[note % 12]}${Math.floor(note / 12) - 1}`;

/** A piano key and where it sits among the white keys. */
export interface PianoKey {
  note: number;
  black: boolean;

  /**
   * The key's place in white-key widths from the piano's left edge. A black
   * key sits a third of a width before the white key that follows it.
   */
  index: number;
}

const BLACK_KEYS = [1, 3, 6, 8, 10];

/** Lay out count piano keys from the MIDI note start. */
export function pianoKeys(start: number, count: number): { keys: PianoKey[]; whiteCount: number } {
  let whiteCount = 0;
  const laidOut = Array.from({ length: count }, (_, at) => {
    const note = start + at;
    const black = BLACK_KEYS.includes(note % 12);

    return { note, black, index: black ? whiteCount - 0.32 : whiteCount++ };
  });

  return { keys: laidOut, whiteCount };
}

/**
 * The keyboard settings that the sequence's draft keeps across tab changes.
 * keyCount is 61, 88 or 128 keys, or FIT for the keys the sequence plays.
 */
export interface KeyboardPreferences {
  keyCount: number;
  live: boolean;
  octave: number;
}

/** Key-count sentinel that fits the sequence's notes to whole octaves. */
export const FIT = 0;

/**
 * The piano's keys: the first key and how many there are.
 *
 * FIT runs from the C at or below the lowest note of span to the B at or
 * above its highest. Without a span, FIT shows 61 keys. 88 keys run from A0
 * like a piano. 61 keys sit around octave, two octaves below its C.
 */
export function keyWindow(keyCount: number, octave: number, span: KeySpan | null): { start: number; count: number } {
  if (keyCount === FIT && span) {
    const start = span.low - (span.low % 12);
    const end = Math.min(127, span.high - (span.high % 12) + 11);
    return { start, count: end - start + 1 };
  }

  const count = keyCount === FIT ? 61 : keyCount;
  if (count === 128) {
    return { start: 0, count };
  }

  if (count === 88) {
    return { start: 21, count };
  }

  const base = (octave + 1) * 12;
  return { start: Math.max(0, Math.min(128 - count, base - 24)), count };
}
