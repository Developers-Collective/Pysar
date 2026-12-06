// Keep the selected sound visible after searches and filter changes. Also
// reveal sounds requested by other views.

import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { SoundRow } from "../../../shared/archives";
import { ALL_KINDS, rowSearch } from "../../core/search/soundSearch";
import { type HiddenBy, hiddenBy, type RevealRequest } from "../../core/workspace/revealSound";
import { clearHeight, type FocusedSound, isNarrowed, ROW_HEIGHT } from "./listViewModel";
import type { ListState, PickState } from "./useListSelection";

// How long a revealed row's pulse lasts, in ms. The away pill stays hidden
// meanwhile.
const PULSE_MS = 1600;

/**
 * A pending lookup of a sound in the current search and filter. With show
 * set, the list scrolls to the sound and pulses it once found.
 */
export interface Seek {
  sound: SoundRow;
  show: boolean;
  key: number;
}

/** Target row index and request counter for scrolling the sound list. */
export interface Jump {
  index: number;
  key: number;
}

/**
 * The selected sound and what hides it from the list. by is null when the
 * sound is in no list at all.
 */
export interface Hidden {
  sound: SoundRow;
  by: HiddenBy | null;
  key: number;
}

let keys = 0;

/** Return a new key for a seek, a jump or a hidden sound. */
export const nextKey = () => ++keys;

/**
 * The reveal state of a sound list: the pending seek, the hidden selected
 * sound and the pending jump. useSoundList creates this state before useReveal
 * runs. Focusing a row changes the state too.
 */
export function useRevealState() {
  const [seek, setSeek] = useState<Seek | null>(null);
  const [hidden, setHidden] = useState<Hidden | null>(null);

  // Set when Show was pressed for a hidden sound. The list scrolls to the
  // sound once the sound is in the list.
  const showFound = useRef(false);
  const [jump, setJump] = useState<Jump | null>(null);
  return { seek, setSeek, hidden, setHidden, showFound, jump, setJump };
}

export type RevealState = ReturnType<typeof useRevealState>;

/** The list state needed to locate and focus a requested sound. */
export interface RevealList extends ListState {
  setSelected: Dispatch<SetStateAction<number | null>>;
  setTotal: Dispatch<SetStateAction<number | null>>;

  /** Latest focused row known to the sound list. */
  focusedRow: RefObject<FocusedSound | null>;
  viewport: RefObject<HTMLDivElement | null>;
  onSelectionChange(sound: SoundRow | null): void;
  reveal: RevealRequest | null;
  onRevealed?(nonce: number): void;
}

/**
 * Finds the selected sound after a search or filter change. Also handles
 * reveals from elsewhere by selecting the sound, scrolling to it and pulsing
 * it.
 */
export function useReveal(state: RevealState, picks: PickState, list: RevealList) {
  const { seek, setSeek, hidden, setHidden, showFound, jump, setJump } = state;
  const { setPicks, anchor, pickJob } = picks;
  const {
    archiveId,
    source,
    query,
    types,
    filterKey,
    selected,
    selectedRow,
    chosen,
    view,
    grid,
    setSelected,
    setTotal,
    focusedRow,
    viewport,
    onSelectionChange,
    reveal,
    onRevealed,
  } = list;

  // Locate the sought sound and select it, scrolling there if show is set. If
  // it isn't in the list, record what hides it.
  useEffect(() => {
    if (!seek) {
      return;
    }

    let live = true;
    const { sound, show } = seek;
    const by = hiddenBy(sound, rowSearch(query), types);
    const located = by ? Promise.resolve(null) : source.locate(archiveId, query, types, sound.sound_id);
    located.then(
      place => {
        if (!live) {
          return;
        }

        setSeek(null);
        if (!place) {
          // The host's search has the final say. A sound that the host can't
          // place is hidden by the search or the filter if one is set.
          // Without either, the sound is in no list at all.
          let filtered = by;
          if (!filtered && isNarrowed(query, types)) {
            filtered = { search: Boolean(query), types: types !== ALL_KINDS };
          }

          setHidden(current => ({
            sound,
            by: filtered,
            key: show || current?.sound.sound_id !== sound.sound_id ? nextKey() : current.key,
          }));
          onSelectionChange(sound);
          return;
        }

        setHidden(null);
        setTotal(known => known ?? place.total);
        setSelected(place.index);
        focusedRow.current = { filter: filterKey, index: place.index, row: sound };
        view.current = { ...view.current, selected: place.index, total: view.current.total ?? place.total };
        if (!show) {
          return;
        }

        showFound.current = false;
        setJump({ index: place.index, key: nextKey() });
        grid.current?.focus({ preventScroll: true });
      },
      () => {
        if (live) {
          setSeek(null);
        }
      },
    );
    return () => {
      live = false;
    };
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
    if (hidden?.sound.sound_id !== sound.sound_id) {
      setHidden(null);
    }
    setSeek({ sound, show: true, key: nextKey() });
  }

  // A reveal from elsewhere, handled once per nonce.
  useEffect(() => {
    if (!reveal) {
      return;
    }

    onRevealed?.(reveal.nonce);
    showSound(reveal.sound);
  }, [reveal?.nonce]);

  // Center the row in the list. Long distances jump to one screen away and
  // glide the rest. Rows already in view don't scroll.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!jump || !element) {
      return;
    }

    const timer = window.setTimeout(() => setJump(current => (current === jump ? null : current)), PULSE_MS);
    const visible = clearHeight(element);
    const top = (jump.index + 1) * ROW_HEIGHT;
    if (top < element.scrollTop + ROW_HEIGHT || top + ROW_HEIGHT > element.scrollTop + visible) {
      const furthest = element.scrollHeight - element.clientHeight;
      const target = Math.max(0, Math.min(furthest, top - visible / 2));
      const distance = target - element.scrollTop;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        element.scrollTop = target;
      } else {
        if (Math.abs(distance) > 2 * visible) {
          element.scrollTop = target - Math.sign(distance) * visible;
        }
        element.scrollTo({ top: target, behavior: "smooth" });
      }
    }

    return () => window.clearTimeout(timer);
  }, [jump]);
}
