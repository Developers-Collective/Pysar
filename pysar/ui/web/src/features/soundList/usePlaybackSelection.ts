// The sound list and the player follow each other. usePlaybackSelection moves
// the list's selection to the sound that the player moved on to, and
// useCueSelection puts the list's selection into the player.

import { type RefObject, useEffect, useRef } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { ALL_KINDS } from "../../core/search/soundSearch";
import type { PlaybackList, PlayerState } from "../player/playerTypes";
import type { SoundPlayer } from "../player/SoundPlayer";
import { followsPlayback, type SoundPicks } from "./selectionModel";
import type { ListViewState } from "./useSoundListState";

// What names the player's sound and its place in a list. The list follows
// the player when this changes.
const playingKey = (playback: PlayerState): string =>
  JSON.stringify([
    playback.documentId,
    playback.sound?.sound_id,
    playback.list?.query,
    playback.list?.types,
    playback.list?.index,
  ]);

interface PlaybackSelectionOptions {
  playback: PlayerState;
  archive: ArchiveDocument;
  types: number;
  state: ListViewState;
  chosen: RefObject<SoundRow | null>;
  picksRef: RefObject<SoundPicks | null>;
  select(index: number, focus?: boolean): void;
}

/**
 * Follow playback without moving a selection the user has changed.
 *
 * The list selects the player's sound when the player moves on by itself,
 * like with Next and Autoplay. The list also puts its own selection into the
 * player (SoundPlayer.cue). Call the returned function right after that, with
 * the player's state. The list then doesn't follow its own cue.
 *
 * Without that the two ran in a circle. The list followed the player to one
 * sound while it cued another, and each side took the other's sound on every
 * render until React gave up.
 */
export function usePlaybackSelection({
  playback,
  archive,
  types,
  state,
  chosen,
  picksRef,
  select,
}: PlaybackSelectionOptions): (cued: PlayerState) => void {
  // The player's sound that the list has seen last. null until the list has
  // shown once.
  const followed = useRef<string | null>(null);

  // Follow the playing sound through Next and Autoplay. When only the search or
  // filter changed, keep the selected sound instead (seek).
  useEffect(() => {
    const playing = playingKey(playback);
    const first = followed.current === null;
    const moved = followed.current !== playing;
    followed.current = playing;

    // chosen stays empty until the restored row is at hand, so the restored
    // view counts as a selection too.
    const selected = chosen.current !== null || state.view.current.selected !== null;
    const active = playback.status === "loading" || playback.status === "playing" || playback.status === "paused";
    if (!followsPlayback({ first, moved, selected, picking: picksRef.current !== null, active })) {
      return;
    }

    const list = playback.list;
    const sameList = list?.query === state.query && (list.types ?? ALL_KINDS) === types;
    if (playback.documentId === archive.id && list && sameList) {
      select(list.index, false);
    }
  }, [
    archive.id,
    state.query,
    types,
    playback.documentId,
    playback.sound?.sound_id,
    playback.list?.query,
    playback.list?.types,
    playback.list?.index,
  ]);

  return cued => {
    followed.current = playingKey(cued);
  };
}

interface CueOptions {
  player: SoundPlayer;
  playback: PlayerState;
  archiveId: string;
  selectedRow: SoundRow | undefined;

  /** The selected row's index. null when no row is selected. */
  selected: number | null;

  /** Return the place of the row at a list index, for Next and Autoplay. */
  place(index: number): PlaybackList;

  /** Tell usePlaybackSelection about the player's state after a cue. */
  cued(playback: PlayerState): void;
}

/**
 * Keep the selected sound waiting in the player unless another sound plays
 * there. A list that only just showed leaves a paused sound alone. A
 * selection that the user makes replaces it. Stop empties the player, and
 * the selection then waits in it again.
 */
export function useCueSelection({ player, playback, archiveId, selectedRow, selected, place, cued }: CueOptions): void {
  function cueSelected(overPaused: boolean): void {
    if (!selectedRow || selected === null) {
      return;
    }

    const before = player.getSnapshot();
    player.cue(archiveId, selectedRow, place(selected), overPaused);

    // The player took the selection. That's no move of the player's own for
    // the list to follow.
    const after = player.getSnapshot();
    if (after !== before) {
      cued(after);
    }
  }

  const shown = useRef(false);
  useEffect(() => {
    const first = !shown.current;
    shown.current = true;
    if (selectedRow) {
      cueSelected(!first);
      player.prepareSound(archiveId, selectedRow.sound_id);
    }
  }, [archiveId, selectedRow?.sound_id, player]);

  const playerEmpty = !playback.sound;
  useEffect(() => {
    if (playerEmpty && !player.getSnapshot().sound) {
      cueSelected(false);
    }
  }, [playerEmpty]);
}
