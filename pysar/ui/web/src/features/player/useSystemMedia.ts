import { useEffect, useRef } from "react";
import { controlAction, type NowPlayingSource, needsReport, nowPlaying, type Reported } from "./nowPlayingModel";
import { onMediaControl, setNowPlaying } from "./playerHost";
import type { SoundPlayer } from "./SoundPlayer";

/**
 * Show what the player plays in the system's media controls, like a music
 * player: Windows' volume flyout and taskbar preview, macOS's Now Playing and
 * MPRIS on Linux. The controls' play, pause, next, previous and seek buttons
 * work the player.
 *
 * sources are the open archives. The one a sound plays from names it.
 */
export function useSystemMedia(player: SoundPlayer, sources: readonly (NowPlayingSource & { id: string })[]): void {
  // The listeners are added once. They read the archives of the latest render.
  const latestSources = useRef(sources);
  latestSources.current = sources;

  useEffect(() => {
    let last: Reported | null = null;

    // The player changes a few dozen times a second while it plays. Only
    // what the system can't count on by itself goes out.
    const report = () => {
      const state = player.getSnapshot();
      const source = latestSources.current.find(each => each.id === state.documentId);
      const next = nowPlaying(state, source, { previous: player.canSkip(-1), next: player.canSkip(1) });
      const at = performance.now();
      if (!needsReport(last, next, at)) {
        return;
      }

      last = { now: next, at };

      // Best effort. Playback doesn't need the system's controls.
      setNowPlaying(next).catch(() => {});
    };

    report();
    const unsubscribe = player.subscribe(report);
    const off = onMediaControl(control => {
      const state = player.getSnapshot();
      const action = controlAction(control, state.status === "playing" || state.status === "loading");
      if (action === "toggle") {
        player.toggle();
      } else if (action === "stop") {
        player.stop();
      } else if (action === "next") {
        void player.skip(1);
      } else if (action === "previous") {
        void player.skip(-1);
      } else if (action === "seek" && control.position !== null) {
        player.seek(control.position);
      }
    });

    return () => {
      unsubscribe();
      off();
    };
  }, [player]);
}
