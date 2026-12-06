import type { KeyboardNoteResult } from "../../../shared/sequences";
import { errorMessage } from "../../core/common";

// How long in ms a released note may still sound. The host cuts releases
// after 3 s (MAX_RELEASE_SECONDS in pysar/ui/playback/keyboard.py).
const FADING_MS = 3500;

// Voice IDs are unique across all players. A new press must never reuse a
// voice that's still fading in the host.
let voices = 0;

type Play = (voice: string, note: number, velocity: number) => Promise<KeyboardNoteResult | null>;
type Send = (voice: string) => Promise<void>;

/**
 * Play keyboard notes through the host, mixed over the playing sound.
 *
 * A release is sent only after its press reached the host. Otherwise a quick
 * tap could overtake it. stop() sends silence at once without waiting for the
 * press: the host remembers a stop that arrives first and plays nothing.
 * Without a silence callback, stop() falls back to a release.
 */
export class KeyboardPlayer {
  private held = new Map<string, { voice: string; pressed: Promise<unknown> }>();

  /** Released voices that may still sound: press id and expiry time. */
  private fading = new Map<string, { id: string; until: number }>();
  private disposed = false;
  private play: Play;
  private letGo: Send;
  private silence: Send | null;
  private report: (error: string) => void;

  constructor(play: Play, letGo: Send, report: (error: string) => void, silence?: Send) {
    this.play = play;
    this.letGo = letGo;
    this.report = report;
    this.silence = silence ?? null;
  }

  /**
   * Start a note for a press, like "computer-KeyA". A press that is held
   * already starts nothing. The host's errors go to report.
   */
  press(id: string, note: number, velocity: number) {
    if (this.disposed || this.held.has(id)) {
      return;
    }

    const voice = `${id}#${++voices}`;
    let played: Promise<KeyboardNoteResult | null>;
    try {
      played = this.play(voice, note, velocity);
    } catch (error) {
      played = Promise.reject(error);
    }

    const pressed = played
      .then(result => {
        if (result && "error" in result && !this.disposed) {
          this.report(result.error);
        }
      })
      .catch(error => {
        if (!this.disposed) {
          this.report(errorMessage(error));
        }
      });
    this.held.set(id, { voice, pressed });
  }

  /** Release a held press. Its note may sound on for up to FADING_MS. */
  release(id: string) {
    const held = this.held.get(id);
    if (!held) {
      return;
    }

    this.held.delete(id);
    this.prune();
    this.fading.set(held.voice, { id, until: performance.now() + FADING_MS });
    void held.pressed.then(() => this.letGo(held.voice)).catch(() => {});
  }

  /** Silence a press at once, held or fading. */
  stop(id: string) {
    const held = this.held.get(id);
    if (held) {
      this.held.delete(id);
      this.quiet(held.voice, held.pressed);
    }

    for (const [voice, fading] of [...this.fading]) {
      if (fading.id === id) {
        this.fading.delete(voice);
        this.quiet(voice);
      }
    }
  }

  /** Silence every note of this player that may still sound. */
  stopAll() {
    for (const id of [...this.held.keys()]) {
      this.stop(id);
    }

    this.prune();
    for (const voice of [...this.fading.keys()]) {
      this.fading.delete(voice);
      this.quiet(voice);
    }
  }

  /** Whether a press is held or its release may still sound. */
  sounding(id: string) {
    this.prune();
    return this.held.has(id) || [...this.fading.values()].some(fading => fading.id === id);
  }

  /**
   * Release every held press. Pass keep to leave the presses whose ids
   * start with it, like notes that a timer releases.
   */
  allOff(keep?: string) {
    for (const id of [...this.held.keys()]) {
      if (!keep || !id.startsWith(keep)) {
        this.release(id);
      }
    }
  }

  /** Release every held press. Later presses play nothing. */
  dispose() {
    this.allOff();
    this.disposed = true;
  }

  private quiet(voice: string, pressed?: Promise<unknown>) {
    const silence = this.silence;
    if (silence) {
      void Promise.resolve()
        .then(() => silence(voice))
        .catch(() => {});
    } else if (pressed) {
      void pressed.then(() => this.letGo(voice)).catch(() => {});
    }
  }

  private prune() {
    const now = performance.now();
    for (const [voice, fading] of [...this.fading]) {
      if (fading.until <= now) {
        this.fading.delete(voice);
      }
    }
  }
}
