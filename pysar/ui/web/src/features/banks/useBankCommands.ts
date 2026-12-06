// Let the window's playback commands act on the Banks view's region player
// while the view shows a bank: the Playback menu, command mode, the media
// keys and the playback keys in the view.
//
// Letters stay with the computer keyboard's piano. S and L play notes there,
// so the view takes only Space, Shift+Space and the arrows that step through
// the regions.

import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import { commandForKey, commandSpec, currentPlatform } from "../../core/commands/commandTable";
import { reportCommandContext, setViewPlayer, type ViewPlayer } from "../soundActions/commandContext";
import type { RegionPlayback } from "./useRegionPlayback";

// What each playback key does to the region player.
const KEYS: Record<string, (player: ViewPlayer) => void> = {
  "playback.toggle": player => player.toggle(),
  "playback.fromStart": player => player.play(),
  "playback.previous": player => player.step(-1),
  "playback.next": player => player.step(1),
};
const SPECS = Object.keys(KEYS).map(commandSpec);

/** What the commands act on: the region player and the picked region. */
export interface RegionTarget {
  playback: RegionPlayback;

  /** Whether a region is picked that the player can play. */
  ready: boolean;
  canStep(by: -1 | 1): boolean;

  /** Pick the region before or after the picked one, playing it if due. */
  step(by: -1 | 1): void;
}

/**
 * Make the region player the window's playback target while the workspace
 * is mounted.
 *
 * Returns a key handler for the workspace. It runs Space and the other
 * playback keys outside text fields and buttons. Keys that the region map
 * and list handled themselves don't reach it.
 */
export function useBankCommands(target: RegionTarget): (event: KeyboardEvent<HTMLElement>) => void {
  // Commands run outside React. They read the latest render's player through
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

  // The host's Playback menu follows what the region player can do.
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

function viewPlayerOf(latest: RefObject<RegionTarget>): ViewPlayer {
  return {
    state: () => {
      const { playback, ready, canStep } = latest.current;

      return {
        playing: playback.playing,
        ready,
        looping: playback.loop,
        autoplay: playback.autoplay,
        canPrevious: canStep(-1),
        canNext: canStep(1),
      };
    },
    toggle: () => latest.current.playback.toggle(),
    play: () => latest.current.playback.replay(),
    stop: () => latest.current.playback.stop(),
    step: by => latest.current.step(by),
    setLoop: on => latest.current.playback.setLoop(on),
    setAutoplay: on => latest.current.playback.setAutoplay(on),
  };
}
