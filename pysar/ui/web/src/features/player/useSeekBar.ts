import {
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { SoundRow } from "../../../shared/archives";
import { clamp } from "../../core/common";
import { keyboardSeek } from "./playerTime";
import type { PlayerState } from "./playerTypes";
import { positionOf, seekLabel } from "./playerWords";
import type { SoundPlayer } from "./SoundPlayer";

/** The sound that a seek bar plays and how long the bar is. */
interface SeekBarOptions {
  documentId: string;
  sound: SoundRow;
  player: SoundPlayer;

  /** The bar's length in seconds until the player has timed the sound. */
  duration: number;

  /**
   * The seconds that the drawing spans when it's timed on its own, like a
   * sequence's score. The playhead and seeking then use scale in place of
   * the duration.
   */
  scale?: number;
}

/** A seek bar's state and the props of its element. */
interface SeekBar {
  state: PlayerState;

  /** Whether the player holds the sound and plays, pauses or loads it. */
  playing: boolean;

  /** The playhead as a fraction of the width, or null when it's hidden. */
  shown: number | null;
  scrubbing: boolean;
  props: HTMLAttributes<HTMLDivElement>;
}

/**
 * Make an element a seek bar for a sound, like the waveform or the sequence
 * timeline.
 *
 * A click plays the sound from that point. A drag scrubs and seeks on
 * release. Keys step like the player bar's slider.
 */
export function useSeekBar({ documentId, sound, player, duration, scale }: SeekBarOptions): SeekBar {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);

  // Drag position as a fraction of the width, null when not dragging. The
  // pointer handlers read the ref, since they can run before a re-render.
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubbing = useRef<number | null>(null);

  const held = state.documentId === documentId && state.sound?.sound_id === sound.sound_id;
  const playing = held && ["playing", "paused", "loading"].includes(state.status);

  // Prefer the player's duration. Pitch makes it differ from the file's length.
  const length = (playing ? state.duration : null) ?? duration;
  const position = playing ? Math.min(state.position, length) : 0;
  const span = scale !== undefined && scale > 0 ? scale : length;

  function seek(seconds: number) {
    if (!(length > 0)) {
      return;
    }

    // Seek the playing sound and keep it paused if it is. Any other sound
    // starts playing there, as does this one once it has ended.
    const target = clamp(seconds, 0, length);
    if (playing && state.duration !== null) {
      player.seek(target);
    } else {
      void player.play(documentId, sound, target);
    }
  }

  function drag(part: number | null) {
    scrubbing.current = part;
    setScrub(part);
  }

  // A drag seeks once, when it ends. Losing the pointer capture ends it too,
  // as when the pointer is released outside the window.
  function letGo() {
    const part = scrubbing.current;
    if (part === null) {
      return;
    }

    drag(null);
    seek(part * span);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    const target = keyboardSeek(event.key, position, length, event.shiftKey);
    if (target === null) {
      return;
    }

    event.preventDefault();
    seek(target);
  }

  let shown: number | null = null;
  if (scrub !== null) {
    shown = scrub;
  } else if (playing && span > 0) {
    shown = clamp(position / span, 0, 1);
  }

  const props: HTMLAttributes<HTMLDivElement> = {
    role: "slider",
    tabIndex: 0,
    "aria-label": seekLabel(sound.name),
    "aria-valuemin": 0,
    "aria-valuemax": Math.round(length * 1000) / 1000,
    "aria-valuenow": Math.round(position * 1000) / 1000,
    "aria-valuetext": positionOf(position, length),
    onPointerDown: event => {
      if (event.button !== 0) {
        return;
      }

      event.currentTarget.setPointerCapture(event.pointerId);
      drag(partAt(event));
    },
    onPointerMove: event => {
      if (scrubbing.current !== null) {
        drag(partAt(event));
      }
    },
    onPointerUp: event => {
      if (scrubbing.current !== null) {
        scrubbing.current = partAt(event);
      }

      letGo();
    },
    onLostPointerCapture: letGo,
    onPointerCancel: () => drag(null),
    onKeyDown,
  };

  return { state, playing, shown, scrubbing: scrub !== null, props };
}

/** Return where the pointer is across the element, from 0 to 1. */
function partAt(event: PointerEvent<HTMLDivElement>): number {
  const box = event.currentTarget.getBoundingClientRect();
  if (!(box.width > 0)) {
    return 0;
  }

  return clamp((event.clientX - box.left) / box.width, 0, 1);
}
