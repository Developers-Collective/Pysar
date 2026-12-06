// Wording for the status bar while the sound list is in front: the selection
// on the left, the sound counts and the keyboard hints.

import { keysOf, type Platform } from "../../core/commands/commandTable";
import { count, plural } from "../../core/wording/words";
import type { StatusSelection } from "../../core/workspace/viewStatus";
import { type Hints, NAVIGATE } from "../../ui/itemViews/itemStatusWords";
import type { SoundPicks } from "./selectionModel";

export const SEARCHING = "Searching…";
const SELECTING = "Selecting…";

/**
 * Describe the list's selection for the status bar. One selected sound shows
 * by its ID and name. Several show as a count, like "12 sounds selected".
 * Return null when no sound is selected.
 *
 * Pass selecting while a slow range selection is still loading its rows.
 */
export function soundSelection(
  picks: SoundPicks | null,
  focused: { id: number; name: string } | null,
  selecting: boolean,
): StatusSelection | null {
  if (selecting) {
    return { text: SELECTING };
  }

  if (picks && picks.size !== 1) {
    return { text: picks.size ? `${count(picks.size)} sounds selected` : "No sounds selected" };
  }

  const one = picks?.size === 1 ? picks.values().next().value! : null;
  if (one) {
    return { id: one.soundId, name: one.name };
  }

  return focused && { id: focused.id, name: focused.name };
}

/**
 * List the sound counts for the status bar, like ["6,781 sounds", "12 shown"].
 * The shown count appears only while a search or filter narrows the list.
 * Pass shown as null while the search is still running.
 */
export function soundCounts(
  archiveSounds: number,
  shown: number | null,
  narrowed: boolean,
  partial: boolean,
): string[] {
  const all = plural(archiveSounds, "sound");
  if (!narrowed) {
    return [all];
  }

  if (shown === null) {
    return [all, SEARCHING];
  }

  const soFar = partial ? " so far" : "";
  return [all, `${count(shown)} shown${soFar}`];
}

/**
 * The sound list's keyboard hints for the status bar's shortcuts button.
 *
 * Pass several while more than one sound is selected. The hints then say how
 * to copy the sounds into another archive.
 */
export function soundHints(platform: Platform, several: boolean): Hints {
  if (several) {
    return { hints: [{ keys: keysOf("edit.copy", platform), label: "Copy" }, { label: "Drag onto a tab to paste" }] };
  }

  return { hints: [NAVIGATE, { keys: "Space", label: "Play" }, { keys: "← →", label: "Seek" }] };
}
