// Let the window's playback commands act on the Waves view's player while the
// view is in front: the Playback menu, command mode, the media keys and the
// playback keys anywhere in the view.

import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import type { WaveRow } from "../../../shared/waves";
import { commandForKey, commandSpec, currentPlatform } from "../../core/commands/commandTable";
import { reportCommandContext, setViewPlayer, type ViewPlayer } from "../soundActions/commandContext";
import type { WavePlayback } from "./useWavePlayback";
import { steppedWave, waveKey } from "./wavesModel";

// What each playback key does to a view's player.
const KEYS: Record<string, (player: ViewPlayer) => void> = {
  "playback.toggle": player => player.toggle(),
  "playback.fromStart": player => player.play(),
  "playback.stop": player => player.stop(),
  "playback.previous": player => player.step(-1),
  "playback.next": player => player.step(1),
  "playback.loop": player => player.setLoop(!player.state().looping),
  "playback.autoplay": player => player.setAutoplay(!player.state().autoplay),
};
const SPECS = Object.keys(KEYS).map(commandSpec);

/** What the commands act on: the waves as the list shows them. */
export interface WaveTarget {
  rows: readonly WaveRow[];

  /** The selected wave. A filter can leave it out of rows. */
  selected: WaveRow | null;
  playback: WavePlayback;

  /** Select the wave before or after the selected one, playing it if due. */
  step(by: -1 | 1): void;
}

/**
 * Make the view's wave player the window's playback target while the view
 * is mounted.
 *
 * Returns a key handler for the view. It runs the playback keys, like S to
 * stop, outside text fields and buttons. Keys that the wave list handled
 * itself don't reach it.
 */
export function useWaveCommands(target: WaveTarget): (event: KeyboardEvent<HTMLElement>) => void {
  // Commands run outside React. They read the latest render's waves through
  // this ref.
  const latest = useRef(target);
  latest.current = target;
  const [player] = useState(() => viewPlayerOf(latest));

  useEffect(() => {
    const unregister = setViewPlayer(player);
    return () => {
      unregister();
      reportCommandContext();
    };
  }, [player]);

  // The host's Playback menu follows what the wave player can do.
  useEffect(() => reportCommandContext());

  return event => {
    const control = event.target instanceof Element && event.target.closest("input, textarea, select, button");
    if (event.defaultPrevented || event.repeat || control) {
      return;
    }

    const spec = commandForKey(event, "localKeys", currentPlatform(), SPECS);
    const run = spec ? KEYS[spec.id] : undefined;
    if (run) {
      event.preventDefault();
      run(player);
    }
  };
}

function viewPlayerOf(latest: RefObject<WaveTarget>): ViewPlayer {
  return {
    state: () => {
      const { rows, selected, playback } = latest.current;
      const key = selected ? waveKey(selected) : null;

      return {
        playing: playback.playing !== null,
        ready: Boolean(selected && !selected.error),
        looping: playback.looping,
        autoplay: playback.autoplay,
        canPrevious: steppedWave(rows, key, -1) !== null,
        canNext: steppedWave(rows, key, 1) !== null,
      };
    },
    toggle: () => {
      const { selected, playback } = latest.current;
      if (selected) {
        playback.toggle(selected);
      } else {
        playback.stop();
      }
    },
    play: () => {
      const { selected, playback } = latest.current;
      if (selected) {
        playback.play(selected);
      }
    },
    stop: () => latest.current.playback.stop(),
    step: by => latest.current.step(by),
    setLoop: on => latest.current.playback.setLoop(on),
    setAutoplay: on => latest.current.playback.setAutoplay(on),
  };
}
