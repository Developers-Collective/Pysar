import { type RefObject, useEffect, useLayoutEffect } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import { getSoundRow } from "../../core/workspace/archiveHost";
import { isGone, rowNow } from "../../core/workspace/soundPresence";
import { type FocusedSound, isNarrowed } from "./listViewModel";
import type { SoundDataSource, SoundView } from "./SoundDataSource";
import { keptBelow } from "./selectionModel";
import type { PickState } from "./useListSelection";
import { nextKey, type RevealState } from "./useReveal";
import type { ListViewState } from "./useSoundListState";

interface ListViewportOptions {
  archive: ArchiveDocument;
  source: SoundDataSource;
  types: number;
  soundCount: number;
  state: ListViewState;
  selectionState: PickState;
  revealState: RevealState;
  chosen: RefObject<SoundRow | null>;
  focusedRow: RefObject<FocusedSound | null>;

  /** Deselect a sound that the archive no longer has. */
  letGo(sound: SoundRow): void;
}

/**
 * Restore the list's scroll position and selection when its archive, search
 * or filter changes. The hook also measures the list's height and saves the
 * view when the list unmounts.
 */
export function useListViewport({
  archive,
  source,
  types,
  soundCount,
  state,
  selectionState,
  revealState,
  chosen,
  focusedRow,
  letGo,
}: ListViewportOptions): void {
  const { normalizedQuery, query, filterKey, previousFilter, previousArchive, view, viewport, frame } = state;

  // On an archive change or a remount, deselect the sounds that the archive no
  // longer has. Sounds past the count go at once. The focused sound goes if
  // the host now has another sound at its ID. This effect runs before the
  // restore below, so the restore doesn't seek a sound that's gone.
  useLayoutEffect(() => {
    selectionState.setPicks(current => current && keptBelow(current, soundCount));
    const held = chosen.current ?? focusedRow.current?.row;
    if (!held) {
      return;
    }

    if (isGone(held, soundCount)) {
      letGo(held);
      return;
    }

    let live = true;
    void rowNow(getSoundRow, archive.id, held.sound_id).then(row => {
      if (live && isGone(held, undefined, row)) {
        letGo(held);
      }
    });
    return () => {
      live = false;
    };
  }, [archive.id, archive.editRevision, soundCount]);

  // A typed search applies after 100 ms without typing, so each keystroke
  // doesn't start a search. Clearing the search applies at once.
  useEffect(() => {
    const timer = window.setTimeout(() => state.setQuery(normalizedQuery), normalizedQuery ? 100 : 0);
    return () => window.clearTimeout(timer);
  }, [normalizedQuery]);

  useLayoutEffect(() => {
    // If only the sound count changed (a paste or its undo), keep the current
    // scroll and selection instead of restoring the saved view.
    const sameFilter = previousFilter.current === filterKey;
    const recounted = sameFilter && previousArchive.current === archive.id;
    previousArchive.current = archive.id;

    let saved: SoundView;
    if (recounted) {
      saved = view.current;
    } else if (sameFilter) {
      saved = source.view(archive.id, query, types);
    } else {
      saved = { query, types, scrollTop: 0, selected: null };
    }

    // Invalidate range fetches (pickRows) for the previous search and filter.
    if (!sameFilter) {
      selectionState.pickJob.current++;
    }

    previousFilter.current = filterKey;
    view.current = saved;
    if (viewport.current) {
      viewport.current.scrollTop = saved.scrollTop;
    }

    state.setScrollTop(saved.scrollTop);
    state.setSelected(saved.selected);

    // A total from before the count changed is stale. Without search or
    // filter the total is the archive's sound count.
    const savedTotal = recounted ? null : saved.total;
    const unfiltered = isNarrowed(query, types) ? null : archive.summary.sound_count;
    state.setTotal(source.total(archive.id, query, types) ?? savedTotal ?? unfiltered);
    state.setError("");

    // Find the selected sound in the new list.
    if (saved.selected === null && chosen.current) {
      revealState.setSeek({ sound: chosen.current, show: revealState.showFound.current, key: nextKey() });
    } else {
      revealState.setHidden(null);
    }
  }, [archive.id, archive.summary.sound_count, query, types, filterKey, source]);

  // Track the list's height. On unmount, save the scroll position and the
  // selection for the next time this archive's list shows.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }

    const measure = () => state.setHeight(element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      source.saveView(archive.id, view.current);
    };
  }, [archive.id, source]);
}
