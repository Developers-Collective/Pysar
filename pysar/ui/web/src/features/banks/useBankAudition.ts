// Live keyboard audition for bank programs via the host's voice synth.

import { useEffect, useMemo, useRef } from "react";
import { KeyboardPlayer } from "../keyboard/KeyboardPlayer";
import { pressBankNote, releaseKeyboardNote } from "./bankHost";

/** Prefix for timer-released notes that stay held across window blur. */
export const TIMED_NOTE = "timed:";

/** Voice controller for pressing and releasing notes on one bank. */
export interface BankAudition {
  press(id: string, program: number, key: number, velocity: number): void;
  release(id: string): void;
  allOff(): void;
}

/** What PianoStrip's keys call when pressed, released or focused. */
export interface KeyActions {
  press(id: string, key: number): void;
  release(id: string): void;
  focus(key: number): void;
}

/**
 * Play and release bank notes through the host synth.
 *
 * Held notes stop on window blur, visibility change or bank switch, except
 * notes whose ID starts with TIMED_NOTE.
 */
export function useBankAudition(
  archiveId: string,
  bankIndex: number | null,
  onError: (message: string) => void,
): BankAudition {
  const player = useRef<KeyboardPlayer | null>(null);

  // KeyboardPlayer sends note requests synchronously from press() and reads
  // the current program number from this ref.
  const program = useRef(0);

  const report = useRef(onError);
  report.current = onError;

  useEffect(() => {
    if (bankIndex === null) {
      return;
    }

    const output = new KeyboardPlayer(
      (voice, key, velocity) =>
        pressBankNote(archiveId, bankIndex, {
          voice,
          program: program.current,
          key,
          velocity,
        }),
      voice => releaseKeyboardNote(voice),
      message => report.current(message),
    );
    player.current = output;

    const stopHeld = (): void => output.allOff(TIMED_NOTE);
    window.addEventListener("blur", stopHeld);
    document.addEventListener("visibilitychange", stopHeld);

    return () => {
      window.removeEventListener("blur", stopHeld);
      document.removeEventListener("visibilitychange", stopHeld);
      output.dispose();

      if (player.current === output) {
        player.current = null;
      }
    };
  }, [archiveId, bankIndex]);

  return useMemo<BankAudition>(
    () => ({
      press(id, number, key, velocity) {
        program.current = number;
        player.current?.press(id, key, velocity);
      },
      release: id => player.current?.release(id),
      allOff: () => player.current?.allOff(),
    }),
    [],
  );
}
