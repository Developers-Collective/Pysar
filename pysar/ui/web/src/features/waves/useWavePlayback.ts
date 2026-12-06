// Play the Waves view's waves on the window's one wave player. Playing a wave
// pauses the window's sound player, and a sound that starts stops the wave.

import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { WaveRow } from "../../../shared/waves";
import { showError } from "../../core/pageErrors";
import { SoundPlayerContext } from "../player/playerContext";
import { WavePlayer } from "./wavePlayer";
import { waveKey } from "./wavesModel";
import { PLAY_FAILED } from "./wavesWords";

const SOUNDING = new Set(["playing", "loading"]);

// How long a picked wave waits before it plays, in ms. A held arrow key picks
// waves faster than this, so only the wave the keys stop on plays.
const AUDITION_MS = 45;

// One wave player per window. Only one wave plays at a time across archives.
let shared: WavePlayer | null = null;
const wavePlayer = () => (shared ??= new WavePlayer());

// Autoplay is one choice for the window's session. It starts on and stays as
// set while switching archives and views.
let autoplayChosen = true;

/** The Waves view's playback: which wave plays, and ways to play one. */
export interface WavePlayback {
  player: WavePlayer;

  /** Key of this archive's wave that plays or starts. null when none does. */
  playing: string | null;

  /** Whether a wave the user picks plays at once. */
  autoplay: boolean;
  setAutoplay(on: boolean): void;

  /**
   * Whether a wave that loops plays until stopped. Otherwise it plays once,
   * and turning looping off lets the playing wave finish its pass.
   */
  looping: boolean;
  setLoop(on: boolean): void;

  /** Stop the wave while it plays. Otherwise play it in place of any other. */
  toggle(row: WaveRow): void;
  play(row: WaveRow): void;

  /**
   * Play a wave the user just picked once the picking pauses. Picking an
   * unreadable wave stops the one that plays.
   */
  audition(row: WaveRow): void;
  stop(): void;
}

/** Play one archive's waves on the window's wave player. */
export function useWavePlayback(archiveId: string): WavePlayback {
  const player = wavePlayer();
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const sounds = useContext(SoundPlayerContext);
  const [autoplay, setChosen] = useState(autoplayChosen);
  const [looping, setLooping] = useState(player.looping);
  const pending = useRef(0);

  // A sound that starts in this window stops the wave. play() pauses the
  // sound for the other way round.
  useEffect(() => {
    if (!sounds) {
      return;
    }

    let before = sounds.getSnapshot().status;
    return sounds.subscribe(() => {
      const status = sounds.getSnapshot().status;
      if (status !== before && SOUNDING.has(status) && player.getSnapshot().status !== "idle") {
        player.stop();
      }
      before = status;
    });
  }, [sounds, player]);

  // Stop this archive's wave, and a wave about to play, when the view goes
  // away.
  useEffect(
    () => () => {
      window.clearTimeout(pending.current);
      if (player.getSnapshot().documentId === archiveId) {
        player.stop();
      }
    },
    [archiveId, player],
  );

  function play(row: WaveRow) {
    window.clearTimeout(pending.current);
    if (row.error) {
      return;
    }

    if (sounds && SOUNDING.has(sounds.getSnapshot().status)) {
      sounds.toggle();
    }

    void player.play(archiveId, row.archive, row.index, waveKey(row)).then(failed => {
      if (failed) {
        showError(PLAY_FAILED, failed);
      }
    });
  }

  function stop() {
    window.clearTimeout(pending.current);
    player.stop();
  }

  function audition(row: WaveRow) {
    window.clearTimeout(pending.current);
    if (!row.error) {
      pending.current = window.setTimeout(() => play(row), AUDITION_MS);
    } else if (player.getSnapshot().status !== "idle") {
      player.stop();
    }
  }

  return {
    player,
    playing: state.documentId === archiveId && state.status !== "idle" ? state.key : null,
    autoplay,
    setAutoplay: on => {
      autoplayChosen = on;
      setChosen(on);
    },
    looping,
    setLoop: on => {
      player.setLoop(on);
      setLooping(on);
    },
    toggle: row => (player.isPlaying(archiveId, waveKey(row)) ? stop() : play(row)),
    play,
    audition,
    stop,
  };
}
