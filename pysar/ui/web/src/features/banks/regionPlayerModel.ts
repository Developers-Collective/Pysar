// The note that the Banks view's player plays for the picked region, and
// how long the player holds it. The player plays a region at its root key,
// or at the region's key nearest to it, and holds the note until the wave
// has played through at that key.

import type { BankProgram, BankRegion, BankWave } from "../../../shared/banks";
import { auditionKey, auditionVelocity } from "./banksModel";

/** An audition note with its program, key, velocity and hold duration. */
export interface RegionNote {
  program: number;
  key: number;
  velocity: number;

  /** Hold duration in seconds. */
  held: number;
}

/** Wave timing facts used to choose an audition note's hold duration. */
export interface HeldWave {
  sampleRate: number | null;
  sampleCount: number | null;

  /** null when Pysar can't tell. PSG squares and noise loop. */
  loops: boolean | null;
}

// Hold waves of unknown length for two seconds, including PSG squares.
const UNKNOWN_HOLD = 2;

// The shortest hold, in seconds. A looping wave is held at least LOOPING_HOLD
// so its loop is heard.
const SHORTEST_HOLD = 0.25;
const LOOPING_HOLD = 1;

// The longest hold, in seconds. The host lets go of any note after 10
// minutes (MAX_HELD_SECONDS in pysar/ui/playback/keyboard.py).
const LONGEST_HOLD = 600;

/**
 * The pause after a release before Loop plays the note again, in seconds.
 * It leaves room to hear the release envelope.
 */
export const REPEAT_GAP = 0.4;

/**
 * How long the player holds the note of a wave, in seconds.
 *
 * The note is held for as long as the wave takes, like 0.4 for a 0.4 s wave.
 * Pass speed when the note doesn't play the wave at its recorded speed: at
 * half speed (0.5) that wave takes 0.8 s.
 *
 * A looping wave is held for at least 1 s. A wave of unknown length is held
 * for 2 s. No note is held longer than 10 minutes.
 */
export function heldSeconds(wave: HeldWave | null | undefined, speed = 1): number {
  const rate = wave?.sampleRate ?? 0;
  const count = wave?.sampleCount ?? 0;
  if (!wave || rate <= 0 || count <= 0) {
    return UNKNOWN_HOLD;
  }

  const shortest = wave.loops === false ? SHORTEST_HOLD : LOOPING_HOLD;
  const seconds = count / rate / (speed > 0 ? speed : 1);

  return Math.min(LONGEST_HOLD, Math.max(shortest, seconds));
}

/**
 * How far the region's nearest key is from its root key, in semitones. 0 when
 * the root key is one of the region's keys. Negative when all of the
 * region's keys are below the root key.
 */
export const rootOffset = (region: BankRegion): number => auditionKey(region) - region.rootKey;

/**
 * How fast key plays a region's wave: 1 is the recorded speed, and each
 * octave below the root key halves it. The region's tune counts too.
 *
 * Pass rooted as false for a program that stores no root key, like a JAudio
 * program. Its waves carry their own root key, so only the tune counts.
 */
export function playSpeed(region: BankRegion, key: number, rooted = true): number {
  return region.tune * (rooted ? 2 ** ((key - region.rootKey) / 12) : 1);
}

/**
 * The region that previous or next steps to from the picked one, or null at
 * either end of the program's regions.
 */
export function steppedRegion(picked: number, count: number, direction: -1 | 1): number | null {
  const next = picked + direction;
  return next >= 0 && next < count ? next : null;
}

/**
 * The note that plays the region at index of program. Its key is the
 * region's root key, or the region's key nearest to it when the root key is
 * none of the region's keys. Pass the velocity the keys play. Null when the
 * program has no such region.
 */
export function regionNote(
  program: BankProgram | null,
  index: number,
  waves: ReadonlyMap<number, BankWave>,
  velocity: number,
): RegionNote | null {
  const region = program?.regions[index];
  if (!program || !region) {
    return null;
  }

  const key = auditionKey(region);
  const speed = playSpeed(region, key, program.stores?.rootKey !== false);

  return {
    program: program.number,
    key,
    velocity: auditionVelocity(region, velocity),
    held: heldSeconds(waves.get(region.wave), speed),
  };
}
