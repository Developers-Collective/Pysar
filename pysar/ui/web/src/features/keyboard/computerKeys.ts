// The computer keyboard as a piano, laid out like most DAWs. The home row from
// A to ; is the white keys and W E T Y U O P above it the black ones. Z and X
// change the octave, C and V the velocity. Keys go by event.code, so they keep
// their place on other layouts.

/** Semitones above the octave's C, keyed by event.code. */
const NOTES: Readonly<Record<string, number>> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
};

export const DEFAULT_OCTAVE = 4;
const MIN_OCTAVE = -1;
const MAX_OCTAVE = 9;

/** MIDI velocities stepped through by the C and V keys. */
const VELOCITIES: readonly number[] = [1, 20, 40, 60, 80, 100, 127];

const NON_TEXT_INPUTS = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

/** What a key does: play a semitone, or step the octave or the velocity. */
export type KeyAction = { semitone: number } | { octave: -1 | 1 } | { velocity: -1 | 1 };

/** The parts of an event target that tell whether the target takes text. */
interface KeyboardTarget {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
  getAttribute?(name: string): string | null;
}

/** Return what the key with event.code code does, or null for none. */
export function keyAction(code: string): KeyAction | null {
  const semitone = NOTES[code];
  if (semitone !== undefined) {
    return { semitone };
  }

  if (code === "KeyZ" || code === "KeyX") {
    return { octave: code === "KeyZ" ? -1 : 1 };
  }

  if (code === "KeyC" || code === "KeyV") {
    return { velocity: code === "KeyC" ? -1 : 1 };
  }

  return null;
}

/**
 * Return the MIDI key that semitone plays in octave, or null outside 0 to
 * 127. Octave 4 starts at C4, key 60.
 */
export function noteAt(semitone: number, octave: number): number | null {
  const note = (octave + 1) * 12 + semitone;
  return note >= 0 && note <= 127 ? note : null;
}

/**
 * Return the octave that holds the middle of a program's keys. range is the
 * program's lowest and highest key. Without a range the octave starts at C4.
 */
export function startOctave(range?: readonly [number, number] | null): number {
  if (!range) {
    return DEFAULT_OCTAVE;
  }

  const middle = Math.round((range[0] + range[1]) / 2);
  return clampOctave(Math.floor(middle / 12) - 1);
}

export function clampOctave(octave: number): number {
  return Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, octave));
}

/** Step to the next preset velocity, keeping velocity at either end. */
export function stepVelocity(velocity: number, step: -1 | 1): number {
  if (step > 0) {
    return VELOCITIES.find(each => each > velocity) ?? velocity;
  }

  const downward = [...VELOCITIES].reverse();
  return downward.find(each => each < velocity) ?? velocity;
}

/**
 * Whether keys typed at target go into a text field, where they mustn't play
 * notes. target can be any event target.
 */
export function typesText(target: unknown): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }

  const element = target as KeyboardTarget;
  if (element.isContentEditable) {
    return true;
  }

  const tag = element.tagName?.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }

  if (tag === "INPUT") {
    return !NON_TEXT_INPUTS.has((element.type ?? "text").toLowerCase());
  }

  return element.getAttribute?.("role") === "textbox";
}
