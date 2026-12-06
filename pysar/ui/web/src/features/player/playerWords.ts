// The player bar's words: its title, time and modes, the track and variation
// popovers and the mark of the archive that a sound plays from. No React
// here: tests load it in Node.

import { count } from "../../core/wording/words";
import { formatPlaybackTime, type PlaybackTimeline } from "./playerTime";
import type { PlayerState } from "./playerTypes";

export const LIVE_FINISHED = "The live playback ended. Play live in Events starts it again.";
export const AUTOPLAY_TITLE =
  "Plays the next sound by itself. It follows the list you started from and stops at its end.";
export const PLAY_ON_SELECT_TITLE = "Plays each sound as you select it.";
export const PLAYBACK_UNAVAILABLE = "The sound can't play here.";

/** Explain the length shown for a sound that holds its last notes. */
export const HOLDS_LENGTH =
  "Its length here is one time through them. Loop off plays that and lets go. Loop holds them.";

/**
 * Say why a sound didn't play. reason is the host's clause, like "the file
 * wave/Galaxy.bcwar is missing".
 */
export const couldntPlay = (reason: string): string => `Couldn't play: ${reason}`;

/**
 * Return the tooltip of a missing file in the player's title. text names the
 * file, like "Missing wave archive wave/Galaxy.bcwar". The tooltip adds that
 * the Locate button picks the file.
 */
export const missingTitle = (text: string): string => `${text}. Locate… picks the file.`;
export const findLabel = (path: string): string => `Locate ${path}`;
export const seekLabel = (name: string): string => `Seek in ${name}`;

/** Say where playback is in a sound, like "0:12.50 of 1:30.00". */
export const positionOf = (position: number, length: number): string =>
  `${formatPlaybackTime(position)} of ${formatPlaybackTime(length)}`;

/**
 * Describe the playback position for the time's tooltip and the position
 * slider, like "0:12.50 of 1:30.00".
 *
 * While the length is unknown, the description says why, like "0:12.50,
 * preparing playback".
 */
export function positionText(state: PlayerState, timeline: PlaybackTimeline): string {
  if (timeline.duration !== null) {
    const known = positionOf(timeline.position, timeline.duration);
    if (!state.loop?.holds || state.error) {
      return known;
    }

    return `${known}. It holds its last notes until the game stops it: this is one time through`;
  }

  const position = formatPlaybackTime(timeline.position);
  if (state.status === "loading" || state.timing) {
    return `${position}, preparing playback`;
  }

  if (state.selection.eventLive) {
    return `${position}, live event: seeking isn't available`;
  }

  if (state.status !== "playing" && state.status !== "paused") {
    return `${position}, duration unknown`;
  }

  // When pysar_core can't find the end of a sound, the sound plays until
  // stopped. With Loop off the host stops the sound after ten minutes.
  const limit = state.looping ? "" : ", ten minutes at most";
  return `${position}, duration unknown: it plays until stopped${limit}`;
}

export const fromLabel = (archive: string): string => `From ${archive}`;

/**
 * Return the tooltip of the mark of the archive that a sound plays from. Pass
 * showable when pressing the mark shows the sound in its list.
 */
export const playingFrom = (archive: string, showable: boolean): string =>
  `Playing from ${archive}${showable ? "\nClick to show it in its list" : ""}`;

export const MUTE_OR_SOLO = "Mute or solo tracks";
export const tracksHeardTitle = (heard: number, total: number): string =>
  `${count(heard)} of ${count(total)} tracks heard`;
export const tracksHeard = (heard: number, total: number): string =>
  heard === total ? `All ${count(total)} heard` : `${count(heard)} of ${count(total)} heard`;
export const muteLabel = (track: string): string => `Mute ${track}`;
export const muteTitle = (track: string, muted: boolean): string => `${muted ? "Unmute" : "Mute"} ${track}`;
export const soloLabel = (track: string): string => `Solo ${track}`;
export const soloTitle = (track: string, soloed: boolean): string => `${soloed ? "Unsolo" : "Solo"} ${track}`;

export const FIRST_VARIATION = "As the game starts it";
export const NO_VARIATION = "No variation matches.";
export const variationTitle = (label: string, description: string): string => `${label}: ${description}`;
export const variationCount = (current: number, total: number): string => `${count(current)} of ${count(total)}`;

/**
 * Report a folder search for missing files, like "Found 3 of 4 missing files
 * in the folder and its subfolders." ambiguous counts the missing files that
 * fit several files of the same name.
 */
export function foundFiles(matched: number, total: number, ambiguous: number): string {
  const found = `Found ${matched} of ${total} missing files in the folder and its subfolders.`;
  if (!ambiguous) {
    return found;
  }

  return `${found} ${ambiguous} fit several files of the same name: locate those one by one.`;
}

/**
 * Say that a folder search missed the held sound's own file, like "Wave
 * archive not found. Search another folder or pick the file." kind names the
 * file's kind, like "wave archive".
 */
export function missingFileNextStep(kind: string): string {
  const what = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
  return `${what} not found. Search another folder or pick the file.`;
}
