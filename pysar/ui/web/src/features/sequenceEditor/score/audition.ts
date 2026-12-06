// Timing and release rules for auditioning score notes. The audition hook
// connects these rules to pointer input and playback.
//
// A click plays a note for its score length (clamped to SHORTEST-LONGEST
// seconds) and then releases it. A note started while the button is down is
// held until the button goes up. It still plays at least its length and at most
// HELD_LONGEST. A new audition silences the previous one at once, release
// included. The host also releases any note after 8 s.

import { clamp } from "../../../core/common";

/** The output that auditions play through. KeyboardPlayer in the app. */
export interface AuditionOutput {
  press(id: string, note: number, velocity: number): void;

  /** Releases a press. It fades out with the instrument's release. */
  release(id: string): void;

  /** Silences a press at once, held or fading. */
  stop(id: string): void;
  stopAll(): void;
}

/** Millisecond clock and timers, injectable for tests. */
export interface AuditionClock {
  now(): number;
  later(run: () => void, milliseconds: number): unknown;
  cancel(timer: unknown): void;
}

export const SHORTEST = 0.25;
export const LONGEST = 1.5;
export const HELD_LONGEST = 6;

interface Audition {
  id: string;
  ends: number;
  held: boolean;
  timer: unknown;
}

/**
 * The player for auditions, played through an AuditionOutput.
 *
 * An audition is one note that sounds briefly while the user edits the
 * score. A new audition silences the one before it. Each audition gets a
 * timer that releases its note. The top of this file says how long a note
 * sounds.
 */
export class Auditions {
  private output: AuditionOutput;
  private clock: AuditionClock;

  /** The note sounding until its timer fires or the button goes up. */
  private current: Audition | null = null;

  /** The last press id. The next audition silences it, even mid-release. */
  private last: string | null = null;
  private count = 0;
  private button = false;
  constructor(output: AuditionOutput, clock: AuditionClock) {
    this.output = output;
    this.clock = clock;
  }

  /** Plays a note. seconds is its length in the score. */
  play(track: number, key: number, velocity: number, seconds: number) {
    this.silenceLast();
    const id = `score:${track}:${key}:${++this.count}`;
    const length = (Number.isFinite(seconds) ? clamp(seconds, SHORTEST, LONGEST) : SHORTEST) * 1000;
    const audition: Audition = { id, ends: this.clock.now() + length, held: this.button, timer: null };
    audition.timer = this.clock.later(() => this.end(audition), audition.held ? HELD_LONGEST * 1000 : length);
    this.current = audition;
    this.last = id;
    this.output.press(id, clamp(Math.round(key), 0, 127), clamp(Math.round(velocity) || 1, 1, 127));
  }

  /** Primary button down. Notes started from now on are held until buttonUp. */
  buttonDown() {
    this.button = true;
  }

  /** Primary button up. A held note ends once it has played its length. */
  buttonUp() {
    this.button = false;
    const audition = this.current;
    if (!audition || !audition.held) {
      return;
    }

    audition.held = false;
    this.clock.cancel(audition.timer);
    const left = audition.ends - this.clock.now();
    if (left <= 0) {
      this.end(audition);
    } else {
      audition.timer = this.clock.later(() => this.end(audition), left);
    }
  }

  stopAll() {
    if (this.current) {
      this.clock.cancel(this.current.timer);
    }
    this.current = null;
    this.last = null;
    this.button = false;
    this.output.stopAll();
  }

  private end(audition: Audition) {
    if (this.current !== audition) {
      return;
    }

    this.current = null;
    this.output.release(audition.id);
  }

  private silenceLast() {
    if (this.current) {
      this.clock.cancel(this.current.timer);
    }
    this.current = null;
    if (this.last !== null) {
      this.output.stop(this.last);
    }
    this.last = null;
  }
}

/** The PlaybackState fields that transportMoved compares. */
export interface TransportMark {
  revision: number;
  status: string;
}

/**
 * Whether the transport played, seeked, stopped, paused or resumed between two
 * states.
 *
 * Play, seek and stop bump the revision. Pause and resume don't. With no
 * earlier state, a sound that starts loading counts as played.
 */
export function transportMoved(before: TransportMark | null, state: TransportMark): boolean {
  if (!before) {
    return state.status === "loading";
  }

  if (state.revision !== before.revision) {
    return true;
  }

  const running = (status: string) => status === "playing" || status === "loading";
  return (state.status === "paused" && running(before.status)) || (before.status === "paused" && running(state.status));
}
