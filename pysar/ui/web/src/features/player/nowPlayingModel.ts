// What the system's media controls show of the player, and when they need to
// hear of a change. The system counts the position on by itself while a sound
// plays, so a report goes out only for a jump.

import type { MediaControl, NowPlaying } from "../../../shared/playback";
import { gameIconSource } from "../../core/common";
import type { PlayerState } from "./playerTypes";

/** Position jump in seconds large enough to notify system media controls. */
const JUMP_SECONDS = 1.5;

/** Archive title and game identity for system media controls. */
export interface NowPlayingSource {
  title: string;
  game?: { name: string; icon?: string } | null;
}

/** Last media report and its performance.now() timestamp in milliseconds. */
export interface Reported {
  now: NowPlaying | null;
  at: number;
}

/**
 * Return what the system's media controls show for the player's state, or
 * null when nothing plays.
 *
 * A sound that ended stays there paused, like in a music player. A sound
 * that failed leaves the controls.
 */
export function nowPlaying(
  state: PlayerState,
  source: NowPlayingSource | undefined,
  can: { previous: boolean; next: boolean },
): NowPlaying | null {
  if (!state.sound || state.status === "idle" || state.status === "error") {
    return null;
  }

  // Without a known game the archive stands in for it. Neither is named twice.
  const game = source?.game?.name;
  const archive = source?.title ?? "";
  return {
    title: state.sound.name,
    artist: game ?? archive,
    album: game && game !== archive ? archive : "",
    playing: state.status === "playing" || state.status === "loading",
    position: state.position,
    duration: state.duration,
    canPrevious: can.previous,
    canNext: can.next,
    artwork: gameIconSource(source?.game?.icon),
  };
}

/**
 * Whether the system's media controls need a report of next. A report is
 * needed when anything but the position changed, or when the position
 * jumped. While a sound plays, the system moves the position on by itself.
 *
 * at is the time of next by performance.now(), in ms.
 */
export function needsReport(last: Reported | null, next: NowPlaying | null, at: number): boolean {
  const before = last?.now ?? null;
  if (before === null || next === null) {
    return before !== next;
  }

  const { position: shown, ...rest } = before;
  const { position, ...others } = next;
  const same = (Object.keys(rest) as (keyof typeof rest)[]).every(key => rest[key] === others[key]);
  if (!same) {
    return true;
  }

  const counted = before.playing ? (at - (last?.at ?? at)) / 1000 : 0;
  return Math.abs(position - (shown + counted)) > JUMP_SECONDS;
}

/**
 * Return what the player does for a media button, given whether it plays
 * now. Return null when the button asks for what's already so, like Play
 * while playing.
 */
export function controlAction(
  control: MediaControl,
  playing: boolean,
): "toggle" | "stop" | "next" | "previous" | "seek" | null {
  switch (control.action) {
    case "play":
      return playing ? null : "toggle";
    case "pause":
      return playing ? "toggle" : null;
    case "seek":
      return control.position === null ? null : "seek";
    default:
      return control.action;
  }
}
