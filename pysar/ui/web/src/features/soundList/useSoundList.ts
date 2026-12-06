import { useEffect, useSyncExternalStore } from "react";
import type { SoundRow } from "../../../shared/archives";
import { platformOf } from "../../core/commands/commandTable";
import { detectPlatform } from "../../core/common";
import { typesWith } from "../../core/workspace/revealSound";
import { useViewStatus } from "../../core/workspace/viewStatus";
import type { PlaybackList } from "../player/playerTypes";
import { soundCounts, soundHints, soundSelection } from "./listStatusWords";
import { type FocusedSound, isNarrowed, OVERSCAN, ROW_HEIGHT, type SoundListProps } from "./listViewModel";
import { SOUND_PAGE_SIZE } from "./SoundDataSource";
import { useAwayHint } from "./useAwayHint";
import { useListActions } from "./useListActions";
import { useListColumns } from "./useListColumns";
import { useListNavigation } from "./useListNavigation";
import { useListSelection, usePickState } from "./useListSelection";
import { useListViewport } from "./useListViewport";
import { useCueSelection, usePlaybackSelection } from "./usePlaybackSelection";
import { nextKey, type RevealList, useReveal, useRevealState } from "./useReveal";
import { useSoundListState } from "./useSoundListState";
import { useSoundPages } from "./useSoundPages";

/**
 * Return the selected row as the list saw it last, for when the row's page
 * has left the cache. The row counts only while the selected index, the
 * search and the filter are the same as when the list saw it.
 */
function heldRow(focused: FocusedSound | null, index: number | null, filter: string): SoundRow | undefined {
  if (focused?.index !== index || focused.filter !== filter) {
    return undefined;
  }

  return focused.row;
}

/**
 * Coordinate virtual rows, selection, playback and menus for a sound list.
 *
 * The result is grouped by topic. state is the list's view, header holds its
 * columns and rows holds the rows in view. The other groups hold what the
 * rows and the keys act on.
 */
export function useSoundList({
  archive,
  query: inputQuery,
  types,
  onTypesChange,
  source,
  player,
  onSelectionChange,
  onOpenDetails,
  onQueryChange,
  selectedSound = null,
  reveal: appReveal = null,
  onRevealed: appRevealed,
}: SoundListProps) {
  useSyncExternalStore(player.subscribe, player.getActivity);
  const playback = player.getSnapshot();
  const header = useListColumns(archive);
  const state = useSoundListState(inputQuery, types, source, archive, header.viewport);
  const revealState = useRevealState();
  const selectionState = usePickState(archive.id, state.initialView.selected);

  // Rows past the archive's sound count are from a page fetched before an
  // undo removed them.
  const soundCount = archive.summary.sound_count;
  const present = (row: SoundRow | undefined) => (row && row.sound_id < soundCount ? row : undefined);
  const rowAt = (index: number) => present(source.row(archive.id, state.query, index, types));
  const place = (index: number): PlaybackList => ({
    query: state.query,
    types,
    index,
    total: state.total ?? undefined,
  });

  const navigation = useListNavigation({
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
  });
  const { chosen, focusedRow, select } = navigation;

  useListViewport({
    archive,
    source,
    types,
    soundCount,
    state,
    selectionState,
    revealState,
    chosen,
    focusedRow,
    letGo: navigation.letGo,
  });

  const start = Math.max(0, Math.floor(state.scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(state.total ?? 0, Math.ceil((state.scrollTop + state.height) / ROW_HEIGHT) + OVERSCAN);
  const firstPage = state.total === null ? 0 : Math.floor(start / SOUND_PAGE_SIZE);
  const lastPage = state.total === null ? 0 : Math.floor(Math.max(start, end - 1) / SOUND_PAGE_SIZE);
  const filters = useSoundPages({ archive, source, types, onTypesChange, state, firstPage, lastPage });

  const cued = usePlaybackSelection({
    playback,
    archive,
    types,
    state,
    chosen,
    picksRef: selectionState.picksRef,
    select,
  });

  const rowAtHand = state.selected === null ? undefined : rowAt(state.selected);
  if (rowAtHand) {
    focusedRow.current = { filter: state.filterKey, index: state.selected!, row: rowAtHand };
  }

  const selectedRow = rowAtHand ?? present(heldRow(focusedRow.current, state.selected, state.filterKey));

  useEffect(() => {
    if (!selectedRow) {
      return;
    }

    chosen.current = selectedRow;
    onSelectionChange(selectedRow);
  }, [selectedRow, onSelectionChange, chosen]);

  const list: RevealList = {
    ...state,
    archiveId: archive.id,
    source,
    types,
    soundCount,
    selectedRow,
    chosen,
    select,
    focusedRow,
    onSelectionChange,
    reveal: navigation.reveal,
    onRevealed: navigation.onRevealed,
  };
  const picking = useListSelection(selectionState, list);
  useReveal(revealState, selectionState, list);

  // Empty sounds (SoundRow.empty) can't be played from the list. An empty
  // sound that the player already holds can still be paused.
  const holds = (row: SoundRow) => playback.documentId === archive.id && playback.sound?.sound_id === row.sound_id;
  const playing = (row: SoundRow) => holds(row) && (playback.status === "playing" || playback.status === "loading");
  const playable = (row: SoundRow) =>
    !row.empty || (holds(row) && ["playing", "loading", "paused"].includes(playback.status));

  // With Play on select on, a sound the user picks plays from its place in
  // the list. Next and Autoplay go on from there.
  function audition(index: number): void {
    const row = rowAt(index);
    if (row && playable(row)) {
      player.audition(archive.id, row, place(index));
    }
  }

  function selectAndAudition(index: number): void {
    select(index);
    audition(index);
  }

  const actions = useListActions({
    archive,
    player,
    state,
    selectedRow,
    pickedRef: picking.pickedRef,
    playable,
    rowAt,
    place,
    isPicked: picking.isPicked,
    select,
    showSound: navigation.showSound,
    onOpenDetails,
  });

  const away = useAwayHint({ selectedRow, state, jump: revealState.jump, seek: revealState.seek, chosen });
  useCueSelection({ player, playback, archiveId: archive.id, selectedRow, selected: state.selected, place, cued });

  // Clear the search or the filter that hides the selected sound. The list
  // scrolls to the sound once it shows.
  function showHidden(): void {
    const hidden = revealState.hidden;
    if (!hidden?.by) {
      return;
    }

    revealState.showFound.current = true;
    if (hidden.by.types) {
      onTypesChange(typesWith(types, hidden.sound, archive.summary));
    }

    if (hidden.by.search) {
      onQueryChange?.("");
    }
  }

  function jumpToSelected(): void {
    if (state.selected === null) {
      return;
    }

    revealState.setJump({ index: state.selected, key: nextKey() });
    state.grid.current?.focus({ preventScroll: true });
  }

  const filtering = state.normalizedQuery !== state.query;
  const picks = selectionState.picks;
  const focused = selectedRow ? { id: selectedRow.sound_id, name: selectedRow.name } : null;
  const several = !picking.selecting && (picks?.size ?? 0) > 1;
  useViewStatus(archive.id, {
    selection: soundSelection(picks, focused, picking.selecting),
    counts: soundCounts(
      soundCount,
      filtering ? null : state.total,
      isNarrowed(state.normalizedQuery, types),
      filters.partial,
    ),
    ...soundHints(platformOf(detectPlatform()), several),
  });

  return {
    state,
    header,
    filtering,
    rows: { start, end, rowAt, rowId: (index: number) => `sound-${archive.id}-${index}` },
    selection: {
      selectedRow,
      picks,
      cleared: navigation.cleared,
      select,
      selectAndAudition,
      clearSelection: navigation.clearSelection,
      pickedRef: picking.pickedRef,
      isPicked: picking.isPicked,
      keepsPicks: picking.keepsPicks,
      extendTo: picking.extendTo,
      togglePick: picking.togglePick,
      pickAll: picking.pickAll,
      dropPicks: picking.dropPicks,
    },
    playback: { state: playback, playing, playable, audition, place },
    actions,
    reveal: { jump: revealState.jump, hidden: revealState.hidden, away, showHidden, jumpToSelected },
    filters,
  };
}

/** The sound list's state and actions, grouped by what they're about. */
export type SoundListModel = ReturnType<typeof useSoundList>;
