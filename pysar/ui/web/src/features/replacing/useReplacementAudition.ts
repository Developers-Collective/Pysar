import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SoundRow } from "../../../shared/archives";
import type { PlayerState } from "../player/playerTypes";
import type { SoundPlayer } from "../player/SoundPlayer";
import { type AuditionSide, type AuditionView, auditionView, KIND_ACCENTS, sideSeconds, startAt } from "./replaceModel";
import type { ReplacePlan } from "./replaceTypes";

/** Playback state and controls for comparing replacement audio. */
export interface Audition {
  /**
   * Whether there's anything to play. Notes can't be heard before they're
   * replaced. The sheet of a sequence plays only the current notes.
   */
  playable: boolean;

  /** Whether to show the A/B switch. */
  switchable: boolean;
  side: AuditionSide;
  view: AuditionView;
  position: number;
  duration: number | null;
  toggle(): void;
  switchTo(side: AuditionSide): void;
  seek(position: number): void;

  /**
   * Stops what the sheet played, for when it closes without replacing.
   *
   * That is the new audio and the current sound if the sheet started it. A
   * sound that already played when the sheet opened keeps playing.
   */
  leave(): void;

  /**
   * Stops the current or the new audio, also when the sheet didn't start it.
   * The sheet calls it after a replacement. The old audio must not play on.
   */
  stop(): void;
}

export const noSubscribe = () => () => {};

export const noSnapshot = () => null;

/**
 * Plays the current and the new audio through the window's player, so the
 * player bar follows and one sound plays at a time. The position carries over
 * from one side to the other.
 */
export function useAudition(
  player: SoundPlayer | null,
  sessionId: string,
  soundId: number,
  plan: ReplacePlan | null,
): Audition {
  const state: PlayerState | null = useSyncExternalStore(
    player?.subscribe ?? noSubscribe,
    player?.getSnapshot ?? noSnapshot,
  );
  const [side, setSide] = useState<AuditionSide>("replacement");

  // The position while the player plays nothing of this sheet. It keeps where
  // the last side was, for the bar and for the next Play.
  const [cue, setCue] = useState(0);
  const token = plan?.audition ?? null;
  const view = auditionView(
    {
      documentId: state?.documentId ?? null,
      soundId: state?.sound?.sound_id ?? null,
      eventPreview: state?.selection.eventPreview,
      status: state?.status ?? "idle",
      position: state?.position ?? 0,
      duration: state?.duration ?? null,
      error: state?.error ?? "",
    },
    sessionId,
    soundId,
    token,
  );
  const shown: AuditionSide = token ? side : "current";
  const ours = view.side !== null;

  // A seek while the player doesn't play the shown side. The player may hold
  // the other side then, or the sound that the list cued. The shown side
  // starts from the sought place.
  const [sought, setSought] = useState(false);
  const live = view.side === shown;
  const followed = live || (ours && !sought);
  const position = followed ? view.position : cue;
  const duration = followed ? (view.duration ?? sideSeconds(plan, view.side!)) : sideSeconds(plan, shown);
  const latest = useRef({ view, position });
  latest.current = { view, position };

  // Whether this sheet started what plays. The sound may already play when
  // the sheet opens, from the list or Details. That playback isn't the
  // sheet's to stop.
  const started = useRef(false);

  const playsOurs = () => {
    const { side } = latest.current.view;
    return side === "replacement" || (side === "current" && started.current);
  };

  // A sheet that closes stops what it played. The new audio isn't in the
  // archive.
  useEffect(
    () => () => {
      if (playsOurs()) {
        player?.stop();
      }
    },
    [player],
  );

  function row(at: AuditionSide): SoundRow {
    const kind = plan?.kind ? KIND_ACCENTS[plan.kind] : "STRM";
    return at === "current"
      ? { sound_id: soundId, name: plan?.name ?? "", sound_type: kind, group_name: null, player_index: 0 }
      : { sound_id: -1, name: plan?.fileName ?? "", sound_type: kind, group_name: null, player_index: 0 };
  }

  function play(at: AuditionSide, from: number, paused: boolean) {
    if (!player || !plan) {
      return;
    }

    started.current = true;
    if (at === "replacement" && token) {
      void player.play(sessionId, row(at), from, paused, null, { eventPreview: token });
    } else {
      void player.play(sessionId, row("current"), from, paused, null, {});
    }
  }

  // A loop set in the sheet gives the new audio another token. What played
  // by the old one goes on by the new one, from where it was.
  const played = useRef(token);
  useEffect(() => {
    const old = played.current;
    played.current = token;
    const now = player?.getSnapshot();
    if (!now || !old || !token || old === token || now.documentId !== sessionId) {
      return;
    }

    if (now.selection.eventPreview === old) {
      const playing = now.status === "playing" || now.status === "loading";
      play("replacement", startAt(now.position, sideSeconds(plan, "replacement")), !playing);
    }
  }, [token]);

  return {
    playable: Boolean(player && plan && !plan.blocked && (token || plan.current)),
    switchable: token !== null,
    side: shown,
    view,
    position,
    duration,
    toggle() {
      if (!player) {
        return;
      }

      if (view.side === shown) {
        player.toggle();
      } else {
        setSought(false);
        play(shown, startAt(position, sideSeconds(plan, shown)), false);
      }
    },
    switchTo(next) {
      setSide(next);
      setSought(false);
      if (!ours || next === view.side) {
        return;
      }

      setCue(view.position);
      play(next, startAt(view.position, sideSeconds(plan, next)), !view.playing);
    },
    seek(to) {
      const most = live ? duration : sideSeconds(plan, shown);
      const target = Math.max(0, most === null ? to : Math.min(to, most));
      if (live && player) {
        player.seek(target);
      } else {
        setCue(target);
        setSought(true);
      }
    },
    leave() {
      if (!playsOurs()) {
        return;
      }

      setCue(latest.current.position);
      player?.stop();
    },
    stop() {
      if (latest.current.view.side === null) {
        return;
      }

      setCue(latest.current.position);
      player?.stop();
    },
  };
}
