import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { SoundRow } from "../../shared/archives";
import { hiddenBy, type HiddenBy, type RevealRequest } from "./revealSound";
import { rowSearch } from "./soundSearch";
import { ROW_HEIGHT } from "./SoundListRow";
import type { ListState, PickState } from "./useListSelection";

// How long a revealed row's pulse lasts. The away pill stays hidden meanwhile.
const PULSE_MS = 1600;

// A pending lookup of a sound in the current search and filter. show scrolls to it and pulses it.
export interface Seek { sound: SoundRow; show: boolean; key: number }
export interface Jump { index: number; key: number }
/** The selected sound and what hides it from the list */
export interface Hidden { sound: SoundRow; by: HiddenBy | null; key: number }
let keys = 0;

export const nextKey = () => ++keys;

/** Reveal state for SoundList. The list also updates it when focusing a row, so it owns the
    state from the start. */
export function useRevealState() {
  const [seek, setSeek] = useState<Seek | null>(null);
  const [hidden, setHidden] = useState<Hidden | null>(null);
  // Show was pressed for a hidden sound. Scroll to it once the list has it.
  const showFound = useRef(false);
  const [jump, setJump] = useState<Jump | null>(null);
  return { seek, setSeek, hidden, setHidden, showFound, jump, setJump };
}

export type RevealState = ReturnType<typeof useRevealState>;

export interface RevealList extends ListState {
  setSelected: Dispatch<SetStateAction<number | null>>;
  setTotal: Dispatch<SetStateAction<number | null>>;
  /** The focused row as the list last saw it (SoundList's focusedRow) */
  focusedRow: RefObject<{ filter: string; index: number; row: SoundRow } | null>;
  viewport: RefObject<HTMLDivElement | null>;
  onSelectionChange(sound: SoundRow | null): void;
  reveal: RevealRequest | null;
  onRevealed?(nonce: number): void;
}

/** Finds the selected sound after a search or filter change. Also handles reveals from
    elsewhere (revealSound.ts) by selecting the sound, scrolling to it and pulsing it. */
export function useReveal(state: RevealState, picks: PickState, list: RevealList) {
  const { seek, setSeek, hidden, setHidden, showFound, jump, setJump } = state;
  const { setPicks, anchor, pickJob } = picks;
  const {
    archiveId, source, query, types, filterKey, selected, selectedRow, chosen, view, grid, setSelected, setTotal, focusedRow, viewport,
    onSelectionChange, reveal, onRevealed,
  } = list;

  // Locate the sought sound and select it, scrolling there if show is set. If it isn't in the
  // list, record what hides it.
  useEffect(() => {
    if (!seek) return;
    let live = true;
    const { sound, show } = seek;
    const by = hiddenBy(sound, rowSearch(query), types);
    (by ? Promise.resolve(null) : source.locate(archiveId, query, types, sound.sound_id)).then(place => {
      if (!live) return;
      setSeek(null);
      if (!place) {
        // The host's search has the final say. A sound it can't place is in no list at all.
        const filtered = by ?? (query || types !== 7 ? { search: Boolean(query), types: types !== 7 } : null);
        setHidden(current => ({ sound, by: filtered, key: show || current?.sound.sound_id !== sound.sound_id ? nextKey() : current.key }));
        onSelectionChange(sound);
        return;
      }
      setHidden(null);
      setTotal(known => known ?? place.total);
      setSelected(place.index);
      focusedRow.current = { filter: filterKey, index: place.index, row: sound };
      view.current = { ...view.current, selected: place.index, total: view.current.total ?? place.total };
      if (!show) return;
      showFound.current = false;
      setJump({ index: place.index, key: nextKey() });
      grid.current?.focus({ preventScroll: true });
    }, () => { if (live) setSeek(null); });
    return () => { live = false; };
  }, [seek, archiveId, query, types, source, onSelectionChange]);

  function showSound(sound: SoundRow) {
    showFound.current = false;
    grid.current?.focus({ preventScroll: true });
    if (selected !== null && selectedRow?.sound_id === sound.sound_id) {
      setSeek(null);
      setHidden(null);
      setJump({ index: selected, key: nextKey() });
      return;
    }
    chosen.current = sound;
    setSelected(null);
    // Select only that sound, wherever it is.
    pickJob.current++;
    anchor.current = null;
    setPicks(null);
    view.current = { ...view.current, selected: null };
    if (hidden?.sound.sound_id !== sound.sound_id) setHidden(null);
    setSeek({ sound, show: true, key: nextKey() });
  }

  // A reveal from elsewhere (revealSound.ts), handled once per nonce.
  useEffect(() => {
    if (!reveal) return;
    onRevealed?.(reveal.nonce);
    showSound(reveal.sound);
  }, [reveal?.nonce]);

  // Center the row in the list. Long distances jump to one screen away and glide the rest.
  // Rows already in view don't scroll.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!jump || !element) return;
    const timer = window.setTimeout(() => setJump(current => current === jump ? null : current), PULSE_MS);
    const visible = element.clientHeight;
    const top = (jump.index + 1) * ROW_HEIGHT;
    if (top < element.scrollTop + ROW_HEIGHT || top + ROW_HEIGHT > element.scrollTop + visible) {
      const target = Math.max(0, Math.min(element.scrollHeight - visible, top - visible / 2));
      const distance = target - element.scrollTop;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) element.scrollTop = target;
      else {
        if (Math.abs(distance) > 2 * visible) element.scrollTop = target - Math.sign(distance) * visible;
        element.scrollTo({ top: target, behavior: "smooth" });
      }
    }
    return () => window.clearTimeout(timer);
  }, [jump]);
}
