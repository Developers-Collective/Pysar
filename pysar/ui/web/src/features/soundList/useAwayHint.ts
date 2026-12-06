import { type RefObject, useRef } from "react";
import type { SoundRow } from "../../../shared/archives";
import { revealShortcut } from "../../core/workspace/revealSound";
import { ROW_HEIGHT } from "./listViewModel";
import type { Jump, Seek } from "./useReveal";
import type { ListViewState } from "./useSoundListState";

type Away = "above" | "below" | null;

interface AwayHintOptions {
  selectedRow: SoundRow | undefined;
  state: ListViewState;
  jump: Jump | null;
  seek: Seek | null;
  chosen: RefObject<SoundRow | null>;
}

/**
 * Return which way the selected row is when more than half of the row is out
 * of view, or null while it shows or a jump is scrolling to it. The row's
 * middle counts the header row above the first sound.
 */
function awayOf({ selected, total, scrollTop, height }: ListViewState, jump: Jump | null): Away {
  if (selected === null || total === null || selected >= total || jump) {
    return null;
  }

  const middle = (selected + 1.5) * ROW_HEIGHT;
  if (middle < scrollTop + ROW_HEIGHT) {
    return "above";
  }

  return middle > scrollTop + height ? "below" : null;
}

/**
 * The hint for a selected sound that has scrolled out of view.
 *
 * away says which way the sound is, "above" or "below". It's null while the
 * sound shows. awayName is the sound's name and keys is the shortcut that
 * reveals it.
 */
export function useAwayHint({ selectedRow, state, jump, seek, chosen }: AwayHintOptions) {
  // While a new search is still finding the row, keep the old value so the
  // pill doesn't flash on every keystroke.
  const awayNow = awayOf(state, jump);
  const wasAway = useRef<Away>(awayNow);
  const away = seek && !seek.show ? wasAway.current : awayNow;
  if (!seek) {
    wasAway.current = awayNow;
  }

  const awayName = selectedRow?.name ?? chosen.current?.name ?? "the selected sound";
  return { away, awayName, keys: revealShortcut() };
}
