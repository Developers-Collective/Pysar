import { useEffect, useMemo, useRef, useState } from "react";
import type { PlayingTargetRequest } from "../../shared/playing";
import type { BankAudition } from "../views/BankKeys";
import { clampOctave, keyAction, noteAt, startOctave, stepVelocity, typesText } from "./computerKeys";

// Notes played into a keyboard's program from the computer keyboard (computerKeys.ts) and
// from MIDI inputs. The computer keyboard plays through the target's audition. MIDI notes
// play in the host (pysar/ui/playback/midi_input.py), so the page only names the target and
// hears back which keys MIDI holds.

export interface PlayingTarget {
  archiveId: string;
  bankIndex: number;
  program: number;
  velocity: number;
  audition: BankAudition;
  /** The program's lowest and highest key. The computer keyboard starts in the octave holding their middle, else at C4. */
  range?: readonly [number, number] | null;
  /** Takes the velocity C and V step to. Without it they change a velocity of the hook's own. */
  onVelocity?(velocity: number): void;
}

/** Plays the computer keyboard and MIDI into target while it's set. Returns the keys they hold. */
export function usePlayingInput(target: PlayingTarget | null): ReadonlySet<number> {
  const computer = useComputerKeys(target);
  const midi = useMidiKeys(target && { archiveId: target.archiveId, bankIndex: target.bankIndex, program: target.program });
  return useMemo(() => !midi.size ? computer : !computer.size ? midi : new Set([...computer, ...midi]), [computer, midi]);
}

/** The first serial of a page loaded at origin (performance.timeOrigin).

    The host keeps each window's highest serial. A reloaded page has to start above it. */
export const firstSerial = (origin: number) => Math.floor(origin) * 1000;

// Orders this page's setPlayingTarget calls
let serial = firstSerial(performance.timeOrigin || Date.now());

/** Has MIDI input play request's program while it's set. Returns the keys MIDI holds.

    The target follows the focused window when several show a keyboard. */
export function useMidiKeys(request: PlayingTargetRequest | null): ReadonlySet<number> {
  const [keys, setKeys] = useState<ReadonlySet<number>>(NO_KEYS);
  const id = request ? JSON.stringify(request) : null;
  useEffect(() => {
    if (id === null) return;
    const target = JSON.parse(id) as PlayingTargetRequest;
    const send = () => { void window.desktop.setPlayingTarget(target, ++serial).catch(() => {}); };
    const clear = () => { void window.desktop.setPlayingTarget(null, ++serial).catch(() => {}); };
    send();
    window.addEventListener("focus", send);
    // A reload skips the cleanup below
    window.addEventListener("pagehide", clear);
    const off = window.desktop.onMidiKeys(held => setKeys(held.length ? new Set(held) : NO_KEYS));
    return () => {
      window.removeEventListener("focus", send);
      window.removeEventListener("pagehide", clear);
      off();
      setKeys(NO_KEYS);
      clear();
    };
  }, [id]);
  return keys;
}

function useComputerKeys(target: PlayingTarget | null): ReadonlySet<number> {
  const [keys, setKeys] = useState<ReadonlySet<number>>(NO_KEYS);
  const latest = useRef(target);
  latest.current = target;
  // C and V's velocity for a target without onVelocity, until the target's own changes
  const own = useRef<number | null>(null);
  const velocity = target?.velocity;
  useEffect(() => { own.current = null; }, [velocity]);
  const id = target ? `${target.archiveId}\n${target.bankIndex}\n${target.program}` : null;
  const audition = target?.audition;
  useEffect(() => {
    const first = latest.current;
    if (id === null || !audition || !first) return;
    const { program } = first;
    let octave = startOctave(first.range);
    // Note by event.code, so a key lets go of what it pressed after the octave changes
    const held = new Map<string, number>();
    const show = () => setKeys(held.size ? new Set(held.values()) : NO_KEYS);
    const releaseAll = () => {
      if (!held.size) return;
      for (const code of held.keys()) audition.release(`computer-${code}`);
      held.clear();
      show();
    };
    const down = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || event.isComposing) return;
      if (typesText(event.target) || document.querySelector("dialog[open]")) return;
      const action = keyAction(event.code);
      if (!action) return;
      event.preventDefault();
      if (event.repeat) return;
      const current = latest.current ?? first;
      if ("semitone" in action) {
        const note = noteAt(action.semitone, octave);
        if (note === null || held.has(event.code)) return;
        held.set(event.code, note);
        audition.press(`computer-${event.code}`, program, note, own.current ?? current.velocity);
        show();
      } else if ("octave" in action) {
        octave = clampOctave(octave + action.octave);
      } else {
        const next = stepVelocity(own.current ?? current.velocity, action.velocity);
        if (current.onVelocity) current.onVelocity(next);
        else own.current = next;
      }
    };
    const up = (event: KeyboardEvent) => {
      // macOS sends no keyup for keys released while ⌘ is down
      if (event.key === "Meta") releaseAll();
      else if (held.delete(event.code)) {
        audition.release(`computer-${event.code}`);
        show();
      }
    };
    const hidden = () => { if (document.hidden) releaseAll(); };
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

const NO_KEYS: ReadonlySet<number> = new Set();
