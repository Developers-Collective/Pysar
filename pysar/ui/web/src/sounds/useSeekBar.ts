import { useRef, useState, useSyncExternalStore, type HTMLAttributes, type KeyboardEvent, type PointerEvent } from "react";
import type { SoundRow } from "../../shared/archives";
import type { PlayerState, SoundPlayer } from "./SoundPlayer";
import { formatPlaybackTime as time, keyboardSeek } from "./playerTime";

/** Seek-bar behaviour for the waveform and the sequence timeline.

    A click plays from there and dragging scrubs until release. Keys step like the player bar's
    slider. shown is the playhead as a fraction of the width, or null while the sound isn't
    playing.

    @param duration The bar's length in seconds until the player has timed the sound.
    @param scale Seconds the drawing spans, for drawings timed on their own like a sequence's
      score. The playhead and seeking use it instead of the duration. */
export function useSeekBar({ documentId, sound, player, duration, scale }: {
  documentId: string; sound: SoundRow; player: SoundPlayer; duration: number; scale?: number;
}): {
  state: PlayerState; playing: boolean; length: number; position: number; shown: number | null; scrubbing: boolean;
  props: HTMLAttributes<HTMLDivElement>;
} {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  // Drag position as a fraction of the width, null when not dragging.
  const [scrub, setScrub] = useState<number | null>(null);
  const scrubbing = useRef<number | null>(null);
  const playing = state.documentId === documentId && state.sound?.sound_id === sound.sound_id &&
    ["playing", "paused", "loading"].includes(state.status);
  // Prefer the player's duration. Pitch makes it differ from the file's length.
  const length = (playing ? state.duration : null) ?? duration;
  const position = playing ? Math.min(state.position, length) : 0;
  const span = scale !== undefined && scale > 0 ? scale : length;

  function seek(seconds: number) {
    if (!(length > 0)) return;
    const target = Math.min(length, Math.max(0, seconds));
    // Seek the playing sound and keep it paused if it is. Any other sound starts playing there,
    // as does this one once it has ended.
    if (playing && state.duration !== null) player.seek(target);
    else void player.play(documentId, sound, target);
  }
  function partAt(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return box.width > 0 ? Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) : 0;
  }
  function drag(part: number | null) {
    scrubbing.current = part;
    setScrub(part);
  }
  // Seeks once, even when the pointer is released outside the window.
  function letGo() {
    const part = scrubbing.current;
    if (part === null) return;
    drag(null);
    seek(part * span);
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.altKey || event.ctrlKey || event.metaKey ? null : keyboardSeek(event.key, position, length, event.shiftKey);
    if (target === null) return;
    event.preventDefault();
    seek(target);
  }

  const shown = scrub !== null ? scrub : playing && span > 0 ? Math.min(1, Math.max(0, position / span)) : null;
  return {
    state, playing, length, position, shown, scrubbing: scrub !== null,
    props: {
      role: "slider", tabIndex: 0, "aria-label": `Seek in ${sound.name}`, "aria-valuemin": 0, "aria-valuemax": Math.round(length * 1000) / 1000,
      "aria-valuenow": Math.round(position * 1000) / 1000, "aria-valuetext": `${time(position)} of ${time(length)}`,
      onPointerDown: event => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag(partAt(event));
      },
      onPointerMove: event => { if (scrubbing.current !== null) drag(partAt(event)); },
      onPointerUp: event => {
        if (scrubbing.current !== null) scrubbing.current = partAt(event);
        letGo();
      },
      onLostPointerCapture: letGo,
      onPointerCancel: () => drag(null),
      onKeyDown,
    },
  };
}
