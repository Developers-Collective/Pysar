import { useEffect, useRef, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { getSoundRow } from "../../core/workspace/archiveHost";
import type { RevealRequest } from "../../core/workspace/revealSound";
import { clearHeight, type FocusedSound, ROW_HEIGHT } from "./listViewModel";
import { keptWithout } from "./selectionModel";
import type { PickState } from "./useListSelection";
import type { RevealState } from "./useReveal";
import type { ListViewState } from "./useSoundListState";

// Local reveal nonces count downward from -1 so they never collide with
// positive nonces issued by workspace-level reveal requests.
let ownReveals = 0;

function nextListReveal(): number {
  return --ownReveals;
}

interface ListNavigationOptions {
  archive: ArchiveDocument;
  state: ListViewState;
  selectionState: PickState;
  revealState: RevealState;
  soundCount: number;

  /** Return the row at a list index from the cached pages. */
  rowAt(index: number): SoundRow | undefined;
  selectedSound: SoundRow | null;
  appReveal: RevealRequest | null;
  appRevealed?(nonce: number): void;
  onSelectionChange(sound: SoundRow | null): void;
}

/**
 * Select, deselect and reveal sounds in the sound list.
 *
 * chosen holds the selected sound across search and filter changes.
 * focusedRow holds the focused row after its page leaves the cache. cleared
 * holds the row that the selection was cleared from. Up and Down go on from
 * there.
 */
export function useListNavigation({
  archive,
  state,
  selectionState,
  revealState,
  soundCount,
  rowAt,
  selectedSound,
  appReveal,
  appRevealed,
  onSelectionChange,
}: ListNavigationOptions) {
  const [ownReveal, setOwnReveal] = useState<RevealRequest | null>(null);
  const toShow = useRef<number | null>(null);
  const chosen = useRef<SoundRow | null>(selectedSound);
  const focusedRow = useRef<FocusedSound | null>(null);
  const cleared = useRef<number | null>(null);

  const reveal = appReveal ?? ownReveal;
  const onRevealed = (nonce: number): void => {
    if (nonce < 0) {
      setOwnReveal(current => (current?.nonce === nonce ? null : current));
    } else {
      appRevealed?.(nonce);
    }
  };

  // Select the row at index. keep leaves the multi-selection as it is, and
  // scroll brings the row into view.
  function select(index: number, focus = true, keep = false, scroll = true): void {
    cleared.current = null;
    state.setSelected(index);

    if (!keep) {
      selectionState.pickJob.current++;
      selectionState.anchor.current = index;
      selectionState.setPicks(null);
    }

    state.view.current = { ...state.view.current, selected: index };
    chosen.current = rowAt(index) ?? null;
    revealState.showFound.current = false;
    revealState.setSeek(null);
    revealState.setHidden(null);

    const element = state.viewport.current;
    if (!element) {
      return;
    }

    // The column headers cover the first row's height of the viewport.
    const top = index * ROW_HEIGHT;
    const clear = clearHeight(element);
    if (scroll && top < element.scrollTop) {
      element.scrollTop = top;
    } else if (scroll && top + ROW_HEIGHT > element.scrollTop + clear - ROW_HEIGHT) {
      element.scrollTop = top + 2 * ROW_HEIGHT - clear;
    }

    if (focus) {
      state.grid.current?.focus({ preventScroll: true });
    }
  }

  // Deselect a sound that the archive no longer has. Another selection stays.
  function letGo(sound: SoundRow): void {
    const held = chosen.current ?? focusedRow.current?.row;
    if (!held || held.sound_id !== sound.sound_id || held.name !== sound.name) {
      return;
    }

    chosen.current = null;
    focusedRow.current = null;
    selectionState.anchor.current = null;
    revealState.showFound.current = false;
    state.view.current = { ...state.view.current, selected: null };
    state.setSelected(null);
    revealState.setSeek(null);
    revealState.setHidden(current => (current?.sound.sound_id === sound.sound_id ? null : current));
    selectionState.setPicks(current => current && keptWithout(current, sound));
    onSelectionChange(null);
  }

  function clearSelection(): void {
    selectionState.pickJob.current++;
    const previous = state.selected;
    chosen.current = null;
    focusedRow.current = null;
    selectionState.anchor.current = null;
    revealState.showFound.current = false;
    state.view.current = { ...state.view.current, selected: null };
    state.setSelected(null);
    selectionState.setPicks(null);
    revealState.setSeek(null);
    revealState.setHidden(null);
    onSelectionChange(null);
    cleared.current = previous;
  }

  // Reveal a sound by its ID. A sound past the archive's count waits until
  // the count grows to include it.
  function showSound(soundId: number): void {
    toShow.current = soundId;
    if (soundId >= soundCount) {
      return;
    }

    toShow.current = null;
    void getSoundRow(archive.id, soundId).then(row => {
      if (row) {
        setOwnReveal({ id: archive.id, sound: row, nonce: nextListReveal() });
      }
    });
  }

  useEffect(() => {
    if (toShow.current !== null) {
      showSound(toShow.current);
    }
  }, [soundCount]);

  return { chosen, focusedRow, cleared, reveal, onRevealed, select, letGo, clearSelection, showSound };
}
