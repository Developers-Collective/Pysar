import type { Dispatch, RefObject, SetStateAction } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import { clamp } from "../../../core/common";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { type Live, type Playback } from "./drawingModel";
import { barOf, rangeStep, tempoAt } from "./scoreLinesModel";
import { type Coarse } from "./scoreViewTypes";
import { positionText } from "./scoreWords";

interface ScorePlaybackOptions {
  live: RefObject<Live>;
  playback: RefObject<Playback>;
  playhead: RefObject<HTMLDivElement | null>;
  readout: RefObject<HTMLSpanElement | null>;
  player: SoundPlayer;
  archive: ArchiveDocument;
  sound: SoundRow;
  setCoarse: Dispatch<SetStateAction<Coarse>>;
  leds: RefObject<Map<number, HTMLSpanElement>>;
  requestDraw: () => void;
  range: [number, number] | null;
  coarse: Coarse;
  follow: boolean;
  setScroll: Dispatch<SetStateAction<number>>;
}

/**
 * Keep the score in step with the player.
 *
 * The hook moves the playhead and the time readout, lights each track's LED
 * while the track sounds and scrolls along while Follow is on. It also watches
 * a range picked on the ruler. rangePlays holds the range that Play started
 * from.
 */
export function useScorePlayback({
  live,
  playback,
  playhead,
  readout,
  player,
  archive,
  sound,
  setCoarse,
  leds,
  requestDraw,
  range,
  coarse,
  follow,
  setScroll,
}: ScorePlaybackOptions) {
  const placePlayhead = () => {
    const state = live.current;
    const position = playback.current.position;
    const element = playhead.current;
    if (element) {
      const x = position === null ? null : (position - state.left) * state.zoom;
      element.hidden = x === null || x < -2 || x > state.width + 2;
      if (x !== null) {
        element.style.transform = `translateX(${x}px)`;
      }
    }
    if (readout.current) {
      const at = position ?? state.cursor;
      readout.current.textContent = state.model ? positionText(barOf(state.model, at), tempoAt(state.model, at)) : "";
    }
  };
  useEffect(() => {
    const update = () => {
      const snapshot = player.getSnapshot();
      const current = snapshot.documentId === archive.id && snapshot.sound?.sound_id === sound.sound_id;
      const active = current && ["playing", "paused", "loading"].includes(snapshot.status);
      playback.current = {
        position: active ? snapshot.position : null,
        playing: current && snapshot.status === "playing",
      };
      live.current.playback = playback.current;
      const next: Coarse = {
        current,
        status: current ? snapshot.status : "idle",
        tracks: current ? (snapshot.selection.tracks ?? null) : null,
        options: current && snapshot.options ? snapshot.options.tracks.map(track => track.id) : null,
        looping: snapshot.looping,
        draft: Boolean(snapshot.selection.sequenceDraft),
      };
      setCoarse(old => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
      const on = new Set(
        current ? snapshot.noteTracks.filter(each => /[1-9a-f]/i.test(each.keys)).map(each => each.track) : [],
      );
      for (const [track, led] of leds.current) {
        led.toggleAttribute("data-on", on.has(track));
      }
      placePlayhead();
      followPlayhead();
      stepRange(current);
      requestDraw();
    };
    update();
    return player.subscribe(update);
  }, [player, archive.id, sound.sound_id]);

  // The ruler range that Play started from. At the range's end, the range
  // plays again with Loop on. Without Loop, playback pauses at the range's
  // start. A seek elsewhere, another sound or the sound's end lets go of the
  // range.
  const rangePlays = useRef<readonly [number, number] | null>(null);
  useEffect(() => {
    const armed = rangePlays.current;
    if (armed && (!range || armed[0] !== range[0] || armed[1] !== range[1])) {
      rangePlays.current = null;
    }
  }, [range]);
  function stepRange(current: boolean) {
    const stretch = rangePlays.current;
    const snapshot = player.getSnapshot();
    if (!stretch) {
      return;
    }

    // The player is idle between selecting a draft and playing it. Keep the
    // range through that.
    if (!current || snapshot.status === "ended" || snapshot.status === "error") {
      rangePlays.current = null;
      return;
    }
    if (snapshot.status !== "playing" || !snapshot.documentId || !snapshot.sound) {
      return;
    }

    const step = rangeStep(stretch, snapshot.position);
    if (step === "outside") {
      rangePlays.current = null;
    } else if (step === "end") {
      void player.play(
        snapshot.documentId,
        snapshot.sound,
        stretch[0],
        !snapshot.looping,
        undefined,
        snapshot.selection,
      );
    }
  }
  useLayoutEffect(placePlayhead);
  useEffect(() => {
    player.prepareOptions();
  }, [player, coarse.status, coarse.current]);

  // The player subscription lasts as long as the sound stays the same. It
  // reads Follow from the latest render through this ref.
  const followRef = useRef(follow);
  followRef.current = follow;
  function followPlayhead() {
    const state = live.current;
    const position = playback.current.position;
    if (!followRef.current || !playback.current.playing || position === null || !state.model) {
      return;
    }

    const span = state.width / state.zoom;
    if (span >= state.model.scale - 0.001) {
      return;
    }

    const x = (position - state.left) / span;
    if (x > 0.92 || x < 0) {
      setScroll(clamp(position - span * 0.08, 0, state.model.scale - span));
    }
  }

  return { rangePlays };
}
