import { type CSSProperties, type KeyboardEvent, useEffect, useRef, useState } from "react";
import styles from "./PlayerBar.module.css";
import { keyboardSeek, type PlaybackTimeline, playbackTimeline } from "./playerTime";
import type { PlayerState } from "./playerTypes";
import type { SoundPlayer } from "./SoundPlayer";

/** Where the user moved the slider in seconds, and for which sound. */
interface Scrub {
  sound: string;
  value: number;
  maximum: number;
}

/** The position slider's state. The player's time shows it too. */
export interface PositionScrub {
  /** The position that the user moved the slider to, else the player's. */
  timeline: PlaybackTimeline;

  /** Move the thumb to value in seconds without seeking yet. */
  move(value: number): void;

  /** Seek to where the thumb was moved. Each move seeks once. */
  commit(): void;

  /** Drop the move without seeking. */
  cancel(): void;
}

interface PositionSliderProps {
  scrub: PositionScrub;

  /** Whether the user can seek: a timed sound that isn't a live event. */
  seekable: boolean;

  /** Whether the player prepares the sound and doesn't know its length yet. */
  preparing: boolean;

  /** The position in words for screen readers, like "0:12.50 of 1:30.00". */
  description: string;
}

/**
 * Keep the position that the user moves the player's slider to. The player
 * seeks only once the move ends, like on release.
 */
export function usePositionScrub(player: SoundPlayer, state: PlayerState): PositionScrub {
  const [scrub, setScrub] = useState<Scrub | null>(null);
  const sound = soundKey(state);

  // Where the user moved the slider, before the player seeks there. The sound
  // key records which sound the slider was moved for.
  const pending = useRef<Scrub | null>(null);
  const currentSound = useRef(sound);
  currentSound.current = sound;

  const active = scrub?.sound === sound && state.duration !== null ? scrub : null;
  const timeline = playbackTimeline(active?.maximum ?? state.duration, active?.value ?? state.position);

  function move(value: number) {
    const moved = { sound, value, maximum: timeline.duration ?? 0 };
    pending.current = moved;
    setScrub(moved);
  }

  // Seek once per move. Release, a key and leaving the slider can all end the
  // same move.
  function commit() {
    const moved = pending.current;
    pending.current = null;
    setScrub(null);
    if (moved && moved.sound === currentSound.current) {
      player.seek(moved.value);
    }
  }

  function cancel() {
    pending.current = null;
    setScrub(null);
  }

  return { timeline, move, commit, cancel };
}

/** The player's position slider. Moving it seeks once the move ends. */
export function PositionSlider({ scrub, seekable, preparing, description }: PositionSliderProps) {
  const { timeline, move, commit, cancel } = scrub;
  const position = timeline.position;
  const maximum = timeline.duration ?? 0;
  const slider = useRef<HTMLInputElement>(null);

  // The change listener below is added once. It reaches the commit of the
  // latest render through this ref.
  const latestCommit = useRef(commit);
  latestCommit.current = commit;

  // Commit on the native "change" event. Every engine fires it for a track
  // click, the end of a drag and a release on the thumb. WebKit tracks the
  // mouse on sliders itself and doesn't always deliver pointerup. Waiting for
  // pointerup left the thumb frozen where it was clicked.
  useEffect(() => {
    const element = slider.current;
    if (!element) {
      return;
    }

    const onRelease = () => latestCommit.current();
    element.addEventListener("change", onRelease);
    return () => element.removeEventListener("change", onRelease);
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const target = keyboardSeek(event.key, position, maximum, event.shiftKey);
    if (target === null || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    event.preventDefault();
    move(target);
  }

  function onKeyUp(event: KeyboardEvent<HTMLInputElement>) {
    if (keyboardSeek(event.key, position, maximum) !== null) {
      commit();
    }
  }

  const played = { "--played": `${timeline.progress ?? 0}%` } as CSSProperties;

  return (
    <div className={styles.seek} style={played} data-disabled={!seekable} aria-busy={preparing}>
      <div className={styles.rail} aria-hidden="true">
        <span />
      </div>
      {/* onInput separates movement from the native change commit. */}
      <input
        ref={slider}
        type="range"
        aria-label="Playback position"
        aria-valuetext={description}
        min={0}
        max={maximum > 0 ? maximum : 1}
        step="any"
        value={timeline.duration === null ? 0 : position}
        disabled={!seekable}
        onInput={event => move(Number(event.currentTarget.value))}
        onChange={() => {}}
        onPointerUp={commit}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={commit}
        onPointerCancel={cancel}
      />
    </div>
  );
}

/**
 * Return a key of what the player plays: the sound, its variation and its
 * event. A move of the slider for another key is stale.
 */
function soundKey(state: PlayerState): string {
  const { documentId, sound, selection } = state;
  const event = selection.eventPreview ?? selection.eventLive ?? "";
  return `${documentId}/${sound?.sound_id}/${selection.variation ?? ""}/${event}`;
}
