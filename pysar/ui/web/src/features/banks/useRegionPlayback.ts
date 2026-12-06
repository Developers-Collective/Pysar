import { useContext, useEffect, useRef, useState } from "react";
import { SoundPlayerContext } from "../player/playerContext";
import { REPEAT_GAP, type RegionNote } from "./regionPlayerModel";
import { type BankAudition, TIMED_NOTE } from "./useBankAudition";

/** Playback controls for one region note with optional looping. */
export interface RegionPlayback {
  playing: boolean;

  /** Seconds since the note started, capped at its hold duration. */
  elapsed: number;
  loop: boolean;
  setLoop(loop: boolean): void;

  /** Whether a region the user picks plays at once. */
  autoplay: boolean;
  setAutoplay(on: boolean): void;
  toggle(): void;

  /** Play the note from its start, in place of one that plays. */
  replay(): void;
  stop(): void;

  /**
   * Play the latest note once the picking pauses. Call it after the user
   * picked a program or a region. Picks in a quick row play only the last.
   */
  audition(): void;
}

// The audition id of the player's note. Its timers release it, so leaving
// the window doesn't (TIMED_NOTE).
const VOICE = `${TIMED_NOTE}region-player`;

// How often the time and the progress move while the note plays, in ms.
const TICK_MS = 100;

// How long a picked region waits before it plays, in ms. A held arrow key
// picks faster than this, so only the region the keys stop on plays.
const AUDITION_MS = 45;

// Autoplay is one choice for the window's session. It starts on and stays as
// set while switching banks, archives and views.
let autoplayChosen = true;

/**
 * Play the picked region's note through the bank's audition.
 *
 * The note is held for its held length and then released. With Loop on it
 * starts again after a short pause. Each start reads the latest note, so a
 * change that was applied in the meantime is heard on the next pass. Pass
 * null while there is no region to play. A playing note then stops at the
 * end of its pass.
 *
 * Starting a note pauses the sound player, like the Waves view does. Like
 * the sound player, the note goes on while the window is in the background.
 */
export function useRegionPlayback(audition: BankAudition, note: RegionNote | null): RegionPlayback {
  const sounds = useContext(SoundPlayerContext);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [loop, setLoop] = useState(false);
  const [autoplay, setChosen] = useState(autoplayChosen);

  // The timers read the latest note and Loop through this ref. A pass that
  // ends after the user picked another region then plays that region.
  const latest = useRef({ note, loop });
  latest.current = { note, loop };
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<number | undefined>(undefined);

  function start(): void {
    const current = latest.current.note;
    if (!current) {
      setStartedAt(null);
      return;
    }

    audition.press(VOICE, current.program, current.key, current.velocity);
    setStartedAt(performance.now());
    timer.current = window.setTimeout(() => {
      audition.release(VOICE);
      timer.current = window.setTimeout(() => {
        if (latest.current.loop) {
          start();
        } else {
          setStartedAt(null);
        }
      }, REPEAT_GAP * 1000);
    }, current.held * 1000);
  }

  function stop(): void {
    window.clearTimeout(pending.current);
    window.clearTimeout(timer.current);
    audition.release(VOICE);
    setStartedAt(null);
  }

  // A note that starts pauses the sound player.
  function restart(): void {
    stop();
    const status = sounds?.getSnapshot().status;
    if (sounds && (status === "playing" || status === "loading")) {
      sounds.toggle();
    }

    start();
  }

  // The note stops when the view goes away. The cleanup reaches the stop of
  // the latest render through this ref.
  const latestStop = useRef(stop);
  latestStop.current = stop;

  useEffect(() => {
    return () => latestStop.current();
  }, []);

  // Move the time and the progress while the note plays. Ten steps a second
  // are enough for a readout. Each step changes the bar's style, and the
  // window chrome (gui_lib/web/chrome.js) measures the title bar again on
  // every style change.
  useEffect(() => {
    if (startedAt === null) {
      return;
    }

    setNow(performance.now());
    const clock = window.setInterval(() => setNow(performance.now()), TICK_MS);

    return () => window.clearInterval(clock);
  }, [startedAt]);

  const held = note?.held ?? 0;
  const elapsed = startedAt === null ? 0 : Math.min(held, Math.max(0, now - startedAt) / 1000);

  return {
    playing: startedAt !== null,
    elapsed,
    loop,
    setLoop,
    autoplay,
    setAutoplay: on => {
      autoplayChosen = on;
      setChosen(on);
    },
    toggle: () => (startedAt !== null ? stop() : restart()),
    replay: restart,
    stop,
    audition: () => {
      window.clearTimeout(pending.current);
      pending.current = window.setTimeout(restart, AUDITION_MS);
    },
  };
}
