import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { KeyboardPlayer } from "../keyboard/KeyboardPlayer";
import { useMidiKeys } from "../keyboard/playingInput";
import { pressKeyboardNote, releaseKeyboardNote } from "./sequenceHost";
import { keys } from "./sequenceKeyboardModel";
import type { KeyboardInstrument } from "./useKeyboardInstrument";

/** The notes that the user holds on the sequence keyboard. */
export interface KeyboardNotes {
  /** How hard a pressed key plays its note, from 1 to 127. */
  velocity: number;
  setVelocity(velocity: number): void;

  /** Why the last note couldn't play, or "". */
  error: string;

  /** Whether the pointer, a computer key or a MIDI device holds the note. */
  isDown(note: number): boolean;

  /**
   * Play a MIDI note until release(id). id names what holds the note, like a
   * computer key's code or a pointer. A second press with the same id does
   * nothing while the first is held.
   */
  press(id: string, note: number): void;
  release(id: string): void;
  releaseAll(): void;

  /**
   * Release a pointer's key when the pointer slides off that key.
   *
   * The pressed key holds pointer capture, so it gets no pointerleave. Call
   * this on every pointer move of a key instead.
   */
  slideOff(event: ReactPointerEvent<HTMLButtonElement>): void;
}

/**
 * Play the keys that the user presses with the instrument's bank and program.
 *
 * Held keys are released when the window loses focus, when the instrument
 * changes and when octave changes, because the computer keys then play other
 * notes. MIDI input plays the same program.
 */
export function useKeyboardNotes(documentId: string, instrument: KeyboardInstrument, octave: number): KeyboardNotes {
  const { bank, bankIndex, program } = instrument;
  const [velocity, setVelocity] = useState(96);
  const [held, setHeld] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const player = useRef<KeyboardPlayer | null>(null);

  // Tell the host which program MIDI input plays. Until the bank loads, MIDI
  // input plays nothing here.
  const midiKeys = useMidiKeys(
    bank
      ? {
          archiveId: documentId,
          soundId: bank.soundId,
          bank: bankIndex,
          program,
        }
      : null,
  );

  useEffect(() => {
    if (!bank) {
      return;
    }

    const output = new KeyboardPlayer(
      (voice, key, velocity) =>
        pressKeyboardNote(documentId, bank.soundId, {
          voice,
          bank: bankIndex,
          program,
          key,
          velocity,
        }),
      voice => releaseKeyboardNote(voice),
      setError,
    );
    player.current = output;
    setHeld({});
    setError("");

    const off = () => {
      output.allOff();
      setHeld({});
    };
    window.addEventListener("blur", off);
    document.addEventListener("visibilitychange", off);

    return () => {
      window.removeEventListener("blur", off);
      document.removeEventListener("visibilitychange", off);
      output.dispose();
      player.current = null;
    };
  }, [bank, documentId, bankIndex, program]);

  useEffect(() => {
    player.current?.allOff();
    setHeld({});
  }, [octave]);

  function press(id: string, note: number) {
    if (!bank || held[id] !== undefined) {
      return;
    }

    setHeld(current => ({ ...current, [id]: note }));
    setError("");
    void player.current?.press(id, note, velocity);
  }

  function release(id: string) {
    player.current?.release(id);
    setHeld(current => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  function releaseAll() {
    player.current?.allOff();
    setHeld({});
  }

  useEffect(() => {
    const up = (event: KeyboardEvent) => {
      if (keys.includes(event.code)) {
        release(event.code);
      }

      // macOS sends no keyup for keys released while Cmd is down. Release them
      // all when Meta lifts.
      else if (event.key === "Meta") {
        for (const code of keys) {
          release(code);
        }
      }
    };
    window.addEventListener("keyup", up);

    return () => window.removeEventListener("keyup", up);
  }, []);

  function slideOff(event: ReactPointerEvent<HTMLButtonElement>) {
    const id = `pointer-${event.pointerId}`;
    if (held[id] === undefined) {
      return;
    }

    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-note]");
    if (under !== event.currentTarget) {
      release(id);
    }
  }

  return {
    velocity,
    setVelocity,
    error,
    isDown: note => Object.values(held).includes(note) || midiKeys.has(note),
    press,
    release,
    releaseAll,
    slideOff,
  };
}
