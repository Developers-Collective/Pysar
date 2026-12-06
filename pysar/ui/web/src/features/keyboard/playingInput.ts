// Notes played into a keyboard's program from the computer keyboard and from
// MIDI inputs. The computer keyboard plays through the target's audition. MIDI
// notes play in the host, so the page only names the target and hears back
// which keys MIDI holds.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { PlayingTargetRequest } from "../../../shared/playing";
import type { BankAudition } from "../banks/useBankAudition";
import { clampOctave, keyAction, noteAt, startOctave, stepVelocity, typesText } from "./computerKeys";
import { onMidiKeys, setPlayingTarget } from "./keyboardHost";

const NO_KEYS: ReadonlySet<number> = new Set();

/** The bank program that the keyboards play and the computer keys' velocity. */
export interface PlayingTarget {
  archiveId: string;
  bankIndex: number;
  program: number;
  velocity: number;
  audition: BankAudition;

  /**
   * The program's lowest and highest key. The computer keyboard starts in the
   * octave that holds the middle of the two. Without a range it starts at C4.
   */
  range?: readonly [number, number] | null;

  /**
   * Called with the velocity that C or V steps to. Without onVelocity the
   * hook keeps that velocity itself until the target's velocity changes.
   */
  onVelocity?(velocity: number): void;
}

/**
 * The first setPlayingTarget serial of a page loaded at origin
 * (performance.timeOrigin, in ms).
 *
 * The host keeps each window's highest serial. A reloaded page has to start
 * above it. Each millisecond leaves room for 1000 serials.
 */
export const firstSerial = (origin: number): number => Math.floor(origin) * 1000;

// A serial number that orders this page's setPlayingTarget calls.
let serial = firstSerial(performance.timeOrigin || Date.now());

// How many of this page's keyboards MIDI input plays now, for the status bar.
let keyboards = 0;
const keyboardListeners = new Set<() => void>();

/**
 * Play the computer keyboard and MIDI input into target while target isn't
 * null. Return the keys held on either of them.
 */
export function usePlayingInput(target: PlayingTarget | null): ReadonlySet<number> {
  const computer = useComputerKeys(target);

  let request: PlayingTargetRequest | null = null;
  if (target) {
    request = { archiveId: target.archiveId, bankIndex: target.bankIndex, program: target.program };
  }

  const midi = useMidiKeys(request);

  return useMemo(() => {
    if (!midi.size) {
      return computer;
    }

    if (!computer.size) {
      return midi;
    }

    return new Set([...computer, ...midi]);
  }, [computer, midi]);
}

/**
 * Whether MIDI input plays a keyboard of this page, like the Banks view's keys.
 * Only then does the host keep the MIDI devices open.
 */
export function useMidiKeyboardShown(): boolean {
  return useSyncExternalStore(subscribeKeyboards, () => keyboards > 0);
}

/**
 * Make MIDI input play the program that request names, while request isn't
 * null. Return the keys that MIDI holds.
 *
 * The target follows the focused window when several show a keyboard.
 */
export function useMidiKeys(request: PlayingTargetRequest | null): ReadonlySet<number> {
  const [keys, setKeys] = useState<ReadonlySet<number>>(NO_KEYS);
  const id = request ? JSON.stringify(request) : null;

  useEffect(() => {
    if (id === null) {
      return;
    }

    const target: PlayingTargetRequest = JSON.parse(id);
    const send = () => {
      void setPlayingTarget(target, ++serial).catch(() => {});
    };

    const clear = () => {
      void setPlayingTarget(null, ++serial).catch(() => {});
    };

    send();
    countKeyboard(1);
    window.addEventListener("focus", send);

    // A reload skips the cleanup below. pagehide clears the target instead.
    window.addEventListener("pagehide", clear);
    const off = onMidiKeys(held => setKeys(held.length ? new Set(held) : NO_KEYS));

    return () => {
      window.removeEventListener("focus", send);
      window.removeEventListener("pagehide", clear);
      off();
      setKeys(NO_KEYS);
      clear();
      countKeyboard(-1);
    };
  }, [id]);

  return keys;
}

/**
 * Play the computer keyboard into target while target isn't null. Return the
 * keys that the computer keyboard holds.
 */
function useComputerKeys(target: PlayingTarget | null): ReadonlySet<number> {
  const [keys, setKeys] = useState<ReadonlySet<number>>(NO_KEYS);
  const latest = useRef(target);
  latest.current = target;

  // The velocity that C and V set for a target without onVelocity. It's
  // dropped when the target's own velocity changes.
  const own = useRef<number | null>(null);
  const velocity = target?.velocity;
  useEffect(() => {
    own.current = null;
  }, [velocity]);

  const id = target ? `${target.archiveId}\n${target.bankIndex}\n${target.program}` : null;
  const audition = target?.audition;
  useEffect(() => {
    const first = latest.current;
    if (id === null || !audition || !first) {
      return;
    }

    const { program } = first;
    let octave = startOctave(first.range);

    // The note that each key pressed, by event.code. A key then releases its
    // own note even after the octave changed.
    const held = new Map<string, number>();
    const show = () => setKeys(held.size ? new Set(held.values()) : NO_KEYS);

    const releaseAll = () => {
      if (!held.size) {
        return;
      }

      for (const code of held.keys()) {
        audition.release(`computer-${code}`);
      }

      held.clear();
      show();
    };

    const down = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.isComposing) {
        return;
      }

      if (typesText(event.target) || document.querySelector("dialog[open]")) {
        return;
      }

      const action = keyAction(event.code);
      if (!action) {
        return;
      }

      event.preventDefault();
      if (event.repeat) {
        return;
      }

      const current = latest.current ?? first;
      if ("semitone" in action) {
        const note = noteAt(action.semitone, octave);
        if (note === null || held.has(event.code)) {
          return;
        }

        held.set(event.code, note);
        audition.press(`computer-${event.code}`, program, note, own.current ?? current.velocity);
        show();
      } else if ("octave" in action) {
        octave = clampOctave(octave + action.octave);
      } else {
        const next = stepVelocity(own.current ?? current.velocity, action.velocity);
        if (current.onVelocity) {
          current.onVelocity(next);
        } else {
          own.current = next;
        }
      }
    };

    const up = (event: KeyboardEvent) => {
      // macOS sends no keyup for keys released while Cmd is down.
      if (event.key === "Meta") {
        releaseAll();
      } else if (held.delete(event.code)) {
        audition.release(`computer-${event.code}`);
        show();
      }
    };

    const hidden = () => {
      if (document.hidden) {
        releaseAll();
      }
    };

    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", releaseAll);
    document.addEventListener("visibilitychange", hidden);

    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", releaseAll);
      document.removeEventListener("visibilitychange", hidden);
      releaseAll();
    };
  }, [id, audition]);

  return keys;
}

function countKeyboard(change: 1 | -1) {
  keyboards += change;
  for (const listener of keyboardListeners) {
    listener();
  }
}

function subscribeKeyboards(listener: () => void): () => void {
  keyboardListeners.add(listener);
  return () => {
    keyboardListeners.delete(listener);
  };
}
