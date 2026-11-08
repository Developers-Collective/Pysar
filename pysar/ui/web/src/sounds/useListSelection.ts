import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { SoundRow } from "../../shared/archives";
import type { TransferSound } from "../../shared/pasting";
import type { SoundDataSource, SoundView } from "./SoundDataSource";
import { inListOrder, keptShown, lastPicked, rangeOf, settled, toggled, transferOf, withRange, type SoundPicks } from "./selectionModel";
import { selectedSounds, setSelectedSounds, takeSelectAll } from "./soundSelection";

/** List state the selection hooks read each render */
export interface ListState {
  archiveId: string;
  source: SoundDataSource;
  query: string;
  types: number;
  /** Rows in the list, null until known */
  total: number | null;
  /** The archive's sound count. Rows past it are from a page fetched before an undo. */
  soundCount: number;
  filterKey: string;
  selected: number | null;
  selectedRow: SoundRow | undefined;
  /** The selected sound. It stays selected across search and filter changes. */
  chosen: RefObject<SoundRow | null>;
  view: RefObject<SoundView>;
  grid: RefObject<HTMLDivElement | null>;
  /** SoundList's select */
  select(index: number, focus?: boolean, keep?: boolean, scroll?: boolean): void;
}

/** The multi-selection from when the list last showed. soundSelection.ts keeps it while the tab
    shows something else. */
function restoredPicks(id: string): SoundPicks | null {
  const sounds = selectedSounds(id);
  return sounds.length > 1 ? new Map(sounds.map(sound => [sound.soundId, sound])) : null;
}

/** Multi-selection state and the Shift anchor. SoundList also updates it when focusing a row,
    so it owns the state from the start. */
export function usePickState(archiveId: string, initialSelected: number | null) {
  // null means only the focused row is selected. Restores a previous multi-selection.
  const [picks, setPicks] = useState<SoundPicks | null>(() => restoredPicks(archiveId));
  const picksRef = useRef(picks);
  picksRef.current = picks;
  // anchor is the last clicked row. pickJob counts picks changes so a range that's still
  // loading can tell it's stale.
  const anchor = useRef<number | null>(initialSelected);
  const pickJob = useRef(0);
  // A slow pickRows job, like ⌘A on a long list. The footer shows progress meanwhile.
  const [picking, setPicking] = useState(0);
  // Restored picks may include sounds the current search doesn't show.
  const restored = useRef(picks !== null);
  return { picks, setPicks, picksRef, anchor, pickJob, picking, setPicking, restored };
}

export type PickState = ReturnType<typeof usePickState>;

/** Multi-selection with Shift, ⌘/Ctrl and ⌘A. Kept across search and filter changes and
    published for Edit > Copy (soundSelection.ts). */
export function useListSelection(state: PickState, list: ListState) {
  const { picks, setPicks, picksRef, anchor, pickJob, picking, setPicking, restored } = state;
  const { archiveId, source, query, types, total, soundCount, filterKey, selected, selectedRow, chosen, view, grid, select } = list;

  // The selection in list order for Copy and drags. Falls back to the focused row.
  const picked = useMemo<TransferSound[]>(() => picks ? inListOrder(picks) : selectedRow ? [transferOf(selectedRow)] : [], [picks, selectedRow]);
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  useEffect(() => { setSelectedSounds(archiveId, picked); }, [archiveId, picked]);
  const isPicked = (index: number, row: SoundRow | undefined) => picks ? Boolean(row && picks.has(row.sound_id)) : selected === index;

  // A row's buttons keep the multi-selection when the row is part of it.
  const keepsPicks = (index: number, row: SoundRow) => picks !== null && isPicked(index, row);

  /** Calls apply with the sounds of rows first to last, fetching missing rows from the host.
      Skips apply if the picks change before the rows arrive.

      @returns Whether the rows were cached and apply already ran. */
  function pickRows(first: number, last: number, apply: (sounds: TransferSound[]) => void): boolean {
    const job = ++pickJob.current;
    const known = source.rowsAtHand(archiveId, query, types, first, last);
    if (known) {
      // Skip rows from a page fetched before an undo removed them.
      apply(known.filter(row => row.sound_id < soundCount).map(transferOf));
      return true;
    }
    // Only show progress once it takes a while.
    const slow = window.setTimeout(() => { if (pickJob.current === job) setPicking(job); }, 150);
    const done = () => {
      window.clearTimeout(slow);
      setPicking(current => current === job ? 0 : current);
    };
    void source.rowsFrom(archiveId, query, types, first, last).then(rows => {
      done();
      if (pickJob.current === job) apply(rows.map(transferOf));
    }, done);
    return false;
  }
  const selecting = picking !== 0 && picking === pickJob.current;

  /** Shift: select anchor to index, or add it with add. Focuses index. */
  function extendTo(index: number, add = false): boolean {
    const [first, last] = rangeOf(anchor.current, selected, index);
    anchor.current ??= selected ?? index;
    const base = picks, focused = selectedRow ? transferOf(selectedRow) : null;
    // If the rows were cached the range is selected before the press can start a drag.
    const atHand = pickRows(first, last, sounds => setPicks(withRange(base, focused, sounds, add)));
    select(index, true, true);
    return atHand;
  }

  /** ⌘ or Ctrl: toggle the row's sound and focus it */
  function togglePick(index: number, row: SoundRow) {
    pickJob.current++;
    setPicks(toggled(picks, selectedRow ? transferOf(selectedRow) : null, transferOf(row)));
    anchor.current = index;
    select(index, true, true);
  }

  function pickAll() {
    if (total) pickRows(0, total - 1, sounds => setPicks(withRange(null, null, sounds, false)));
  }
  const latestPickAll = useRef(pickAll);
  latestPickAll.current = pickAll;

  // macOS menu bar Select All while the list has focus. ⌘A may never reach the page as a key
  // event. The browser starts the select-all with a selectstart on body, so catch that.
  useEffect(() => {
    function selectStart(event: Event) {
      if (event.target !== document.body && event.target !== document.documentElement) return;
      if (!grid.current?.contains(document.activeElement)) return;
      event.preventDefault();
      latestPickAll.current();
    }
    document.addEventListener("selectstart", selectStart);
    return () => document.removeEventListener("selectstart", selectStart);
  }, []);
  // Select All from the page-drawn menu on Windows and Linux. The menu holds focus, so focus
  // the list again for the keys that follow.
  useEffect(() => takeSelectAll(() => {
    grid.current?.focus({ preventScroll: true });
    latestPickAll.current();
  }), []);

  // Collapse a selection down to one sound back to the focused-row model (settled() in
  // selectionModel.ts). If the remaining sound isn't the focused one, locate and focus it.
  const focusedId = selected !== null ? selectedRow?.sound_id ?? null : chosen.current?.sound_id ?? null;
  useLayoutEffect(() => {
    const next = settled(picks, focusedId);
    if (next === "keep") return;
    if (next === "single") { setPicks(null); return; }
    let live = true;
    const from = view.current.selected;
    void source.locate(archiveId, query, types, next.soundId).then(place => {
      // Skip if the selection or focus changed meanwhile. The effect runs again for that.
      if (live && place && picksRef.current === picks && view.current.selected === from) select(place.index, false, false, false);
    }, () => {});
    return () => { live = false; };
  }, [picks, focusedId, selected, archiveId, query, types, source]);

  // Drop picks the list no longer shows after a search or filter change or a restore. Rows are
  // in id order, so fetching up to the last picked id is enough. The focused sound is found
  // again by useReveal's seek and becomes the Shift anchor.
  const pickFilter = useRef(filterKey);
  useEffect(() => {
    const changed = pickFilter.current !== filterKey;
    pickFilter.current = filterKey;
    if (changed) anchor.current = null;
    if (!changed && !restored.current) return;
    restored.current = false;
    const kept = picksRef.current;
    // Without search or filter every sound is in the list.
    if (!kept?.size || (!query && types === 7)) return;
    const last = lastPicked(kept);
    const job = ++pickJob.current;
    void source.rowsFrom(archiveId, query, types, 0, Infinity, rows => (rows[rows.length - 1]?.sound_id ?? -1) < last).then(rows => {
      if (pickJob.current !== job) return;
      const shown = new Set(rows.map(row => row.sound_id));
      setPicks(current => current === kept ? keptShown(kept, shown) : current);
    }, () => {});
  }, [archiveId, filterKey, query, types, source]);

  return { pickedRef, isPicked, keepsPicks, selecting, extendTo, togglePick, pickAll };
}
