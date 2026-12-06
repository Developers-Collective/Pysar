import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SoundRow } from "../../../shared/archives";
import type { TransferSound } from "../../../shared/pasting";
import { selectedSounds, setSelectedSounds, takeSelectAll } from "../../core/workspace/soundSelection";
import { isNarrowed } from "./listViewModel";
import type { SoundDataSource, SoundView } from "./SoundDataSource";
import {
  inListOrder,
  keptShown,
  lastPicked,
  rangeOf,
  type SoundPicks,
  settled,
  toggled,
  transferOf,
  withRange,
} from "./selectionModel";

/** Current list state read by selection hooks on each render. */
export interface ListState {
  archiveId: string;
  source: SoundDataSource;
  query: string;
  types: number;

  /** Number of list rows. null until known. */
  total: number | null;

  /**
   * The archive's sound count. Rows past it are from a page fetched before an
   * undo.
   */
  soundCount: number;
  filterKey: string;
  selected: number | null;
  selectedRow: SoundRow | undefined;

  /** The selected sound. It stays selected across search and filter changes. */
  chosen: RefObject<SoundRow | null>;
  view: RefObject<SoundView>;
  grid: RefObject<HTMLDivElement | null>;

  /** Select the row at the given list index. */
  select(index: number, focus?: boolean, keep?: boolean, scroll?: boolean): void;
}

/**
 * The multi-selection from when the list last showed. soundSelection.ts keeps
 * it while the tab shows something else.
 */
function restoredPicks(id: string): SoundPicks | null {
  const sounds = selectedSounds(id);
  return sounds.length > 1 ? new Map(sounds.map(sound => [sound.soundId, sound])) : null;
}

/**
 * The multi-selection state and the Shift anchor. useSoundList creates this
 * state before useListSelection runs. Focusing a row in useSoundList changes
 * the state too.
 */
export function usePickState(archiveId: string, initialSelected: number | null) {
  // picks is null when only the focused row is selected. It starts with the
  // multi-selection from when the list last showed.
  const [picks, setPicks] = useState<SoundPicks | null>(() => restoredPicks(archiveId));
  const picksRef = useRef(picks);
  picksRef.current = picks;

  // anchor is the last clicked row. pickJob counts picks changes so a range
  // that's still loading can tell it's stale.
  const anchor = useRef<number | null>(initialSelected);
  const pickJob = useRef(0);

  // The number of a slow pickRows job, like Cmd+A on a long list. 0 when no job
  // is slow. The footer shows progress while that job runs.
  const [picking, setPicking] = useState(0);

  // Restored picks may include sounds that the current search doesn't show.
  // useListSelection checks them once against the list.
  const restored = useRef(picks !== null);
  return { picks, setPicks, picksRef, anchor, pickJob, picking, setPicking, restored };
}

export type PickState = ReturnType<typeof usePickState>;

/**
 * Multi-selection with Shift, Cmd/Ctrl and Cmd+A. Kept across search and filter
 * changes and published for Edit > Copy.
 */
export function useListSelection(state: PickState, list: ListState) {
  const { picks, setPicks, picksRef, anchor, pickJob, picking, setPicking, restored } = state;
  const {
    archiveId,
    source,
    query,
    types,
    total,
    soundCount,
    filterKey,
    selected,
    selectedRow,
    chosen,
    view,
    grid,
    select,
  } = list;

  // The selection in list order for Copy and drags. Without a multi-selection
  // it's the focused row.
  const picked = useMemo<TransferSound[]>(() => {
    if (picks) {
      return inListOrder(picks);
    }

    return selectedRow ? [transferOf(selectedRow)] : [];
  }, [picks, selectedRow]);
  const pickedRef = useRef(picked);
  pickedRef.current = picked;

  useEffect(() => {
    setSelectedSounds(archiveId, picked);
  }, [archiveId, picked]);

  const isPicked = (index: number, row: SoundRow | undefined) =>
    picks ? Boolean(row && picks.has(row.sound_id)) : selected === index;

  // A row's buttons keep the multi-selection when the row is part of it.
  const keepsPicks = (index: number, row: SoundRow) => picks !== null && isPicked(index, row);

  // Call apply with the sounds of rows first to last, fetching missing rows
  // from the host. Skip apply if the picks change before the rows arrive.
  // Return whether the rows were cached and apply already ran.
  function pickRows(first: number, last: number, apply: (sounds: TransferSound[]) => void): boolean {
    const job = ++pickJob.current;
    const known = source.rowsAtHand(archiveId, query, types, first, last);
    if (known) {
      // Skip rows from a page fetched before an undo removed them.
      apply(known.filter(row => row.sound_id < soundCount).map(transferOf));
      return true;
    }

    // Only show progress once the rows take longer than 150 ms.
    const slow = window.setTimeout(() => {
      if (pickJob.current === job) {
        setPicking(job);
      }
    }, 150);
    const done = () => {
      window.clearTimeout(slow);
      setPicking(current => (current === job ? 0 : current));
    };
    void source.rowsFrom(archiveId, query, types, first, last).then(rows => {
      done();
      if (pickJob.current === job) {
        apply(rows.map(transferOf));
      }
    }, done);
    return false;
  }

  const selecting = picking !== 0 && picking === pickJob.current;

  // Shift: select the rows from the anchor to index and focus index. Pass add
  // to add the range to the picks instead of replacing them. Return whether
  // the rows were cached and the range is already selected.
  function extendTo(index: number, add = false): boolean {
    const [first, last] = rangeOf(anchor.current, selected, index);
    anchor.current ??= selected ?? index;
    const base = picks;
    const focused = selectedRow ? transferOf(selectedRow) : null;

    // If the rows were cached the range is selected before the press can start
    // a drag.
    const atHand = pickRows(first, last, sounds => setPicks(withRange(base, focused, sounds, add)));
    select(index, true, true);
    return atHand;
  }

  // Ctrl-click and Cmd-click toggle selection and move focus to that row.
  function togglePick(index: number, row: SoundRow): void {
    pickJob.current++;
    setPicks(toggled(picks, selectedRow ? transferOf(selectedRow) : null, transferOf(row)));
    anchor.current = index;
    select(index, true, true);
  }

  function pickAll(): void {
    if (total) {
      pickRows(0, total - 1, sounds => setPicks(withRange(null, null, sounds, false)));
    }
  }

  // Leave the multi-selection while no row is focused.
  function dropPicks(): void {
    pickJob.current++;
    setPicks(null);
  }

  const latestPickAll = useRef(pickAll);
  latestPickAll.current = pickAll;

  // macOS menu bar Select All while the list has focus. Cmd+A may never reach
  // the page as a key event. The browser starts the select-all with a
  // selectstart on body, so catch that.
  useEffect(() => {
    function selectStart(event: Event) {
      if (event.target !== document.body && event.target !== document.documentElement) {
        return;
      }

      if (!grid.current?.contains(document.activeElement)) {
        return;
      }

      event.preventDefault();
      latestPickAll.current();
    }

    document.addEventListener("selectstart", selectStart);
    return () => document.removeEventListener("selectstart", selectStart);
  }, []);

  // Select All from the page-drawn menu on Windows and Linux. The menu holds
  // focus, so focus the list again for the keys that follow.
  useEffect(() => {
    return takeSelectAll(() => {
      grid.current?.focus({ preventScroll: true });
      latestPickAll.current();
    });
  }, []);

  // A multi-selection that shrinks to one sound becomes a plain focused row
  // again (settled()). If that sound isn't the focused one, locate it in the
  // list and focus it.
  const focusedId = selected !== null ? (selectedRow?.sound_id ?? null) : (chosen.current?.sound_id ?? null);
  useLayoutEffect(() => {
    const next = settled(picks, focusedId);
    if (next === "keep") {
      return;
    }

    if (next === "single") {
      setPicks(null);
      return;
    }

    let live = true;
    const from = view.current.selected;
    void source.locate(archiveId, query, types, next.soundId).then(
      place => {
        // Skip if the selection or focus changed meanwhile. The effect runs
        // again for that.
        if (live && place && picksRef.current === picks && view.current.selected === from) {
          select(place.index, false, false, false);
        }
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [picks, focusedId, selected, archiveId, query, types, source]);

  // After a search or filter change or a restore, take the sounds that the
  // list no longer shows out of the picks. Rows are in ID order, so fetching
  // up to the last picked ID is enough. useReveal's seek finds the focused
  // sound again, and that sound becomes the Shift anchor.
  const pickFilter = useRef(filterKey);
  useEffect(() => {
    const changed = pickFilter.current !== filterKey;
    pickFilter.current = filterKey;
    if (changed) {
      anchor.current = null;
    }

    if (!changed && !restored.current) {
      return;
    }

    restored.current = false;
    const kept = picksRef.current;

    // Without search or filter every sound is in the list.
    if (!kept?.size || !isNarrowed(query, types)) {
      return;
    }

    const last = lastPicked(kept);
    const job = ++pickJob.current;
    void source
      .rowsFrom(archiveId, query, types, 0, Infinity, rows => (rows[rows.length - 1]?.sound_id ?? -1) < last)
      .then(
        rows => {
          if (pickJob.current !== job) {
            return;
          }

          const shown = new Set(rows.map(row => row.sound_id));
          setPicks(current => (current === kept ? keptShown(kept, shown) : current));
        },
        () => {},
      );
  }, [archiveId, filterKey, query, types, source]);

  return { pickedRef, isPicked, keepsPicks, selecting, extendTo, togglePick, pickAll, dropPicks };
}
