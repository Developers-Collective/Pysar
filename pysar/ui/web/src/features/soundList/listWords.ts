// Wording for the sound list: its counts, row buttons, filters, state icons,
// pills and empty states.

import type { SoundStateName } from "../../../shared/archives";
import { withKeys } from "../../core/commands/commandTable";
import { STATE_LABELS } from "../../core/search/soundSearch";
import { andList, count, plural } from "../../core/wording/words";
import type { HiddenBy } from "../../core/workspace/revealSound";
import { activeFilters } from "./soundFilters";

/**
 * Format the list's sound count, like "6,781 sounds", or "12 sounds so far"
 * while the host is still counting the sounds that match a state filter.
 */
export const soundCount = (total: number, partial: boolean): string =>
  `${plural(total, "sound")}${partial ? " so far" : ""}`;
export const LOAD_FAILED = "Couldn't load the sounds.";

const NO_FILTER_MATCH = "No sounds match these filters. Clear them to see every sound.";
const NO_MATCH = "No matching sounds. Try another search.";
const NO_SOUNDS = "No sounds. Add one with New sound…";

/** Say why the list shows no sounds. A filter outranks the search. */
export function emptyListText(filtered: boolean, searched: boolean): string {
  if (filtered) {
    return NO_FILTER_MATCH;
  }

  return searched ? NO_MATCH : NO_SOUNDS;
}

export const playTitle = (playing: boolean): string => withKeys(playing ? "Pause" : "Play", "sound.play");
export const ADDED_TITLE = "Added in Pysar. It isn't one of the game's sounds.";
export const detailsLabel = (name: string): string => `Details of ${name}`;
export const detailsTitle = (): string => withKeys("Details", "sound.details");
export const renameLabel = (name: string): string => `New name for ${name}`;

export const scrollTitle = (keys: string): string => `Scroll to the selected sound (${keys})`;
export const scrollLabel = (name: string): string => `Scroll to the selected sound ${name}`;

// Plural nouns for the kinds that the filter can hide.
const HIDDEN_KINDS: Record<string, string> = { SEQ: "sequences", WAVE: "waves", STRM: "streams" };

/**
 * Say why the selected sound is missing from the list, like "is hidden by the
 * search". The pill shows the reason after the sound's name. Pass null when
 * the sound is in no list at all.
 */
export function hiddenReason(by: HiddenBy | null): string {
  if (!by) {
    return "isn't in this list";
  }

  if (by.search && by.types) {
    return "is hidden by the search and the filter";
  }

  return by.search ? "is hidden by the search" : "is hidden by the filter";
}

/**
 * Format the tooltip of the Show button on the hidden pill, like "Clear the
 * search and show waves too".
 *
 * Pass shownState when the state filter hides the sound, like "edited or
 * missing". The tooltip then offers to stop showing only sounds in those
 * states instead of showing the sound's kind.
 */
export function showHiddenTitle(by: HiddenBy, soundType: string, shownState: string | null): string {
  const steps: string[] = [];
  if (by.search) {
    steps.push("clear the search");
  }

  if (by.types && shownState) {
    steps.push(`stop showing only ${shownState} sounds`);
  } else if (by.types) {
    steps.push(`show ${HIDDEN_KINDS[soundType] ?? "its kind"} too`);
  }

  const title = steps.join(" and ");
  return title.charAt(0).toUpperCase() + title.slice(1);
}

/**
 * Format the filter button's label. The label is "Filter" when no filter is
 * on. One or two filters show their names, like "Sequences, Loops". More
 * filters show their count, like "3 filters".
 */
export function filterLabel(types: number): string {
  const active = activeFilters(types);
  if (!active.length) {
    return "Filter";
  }

  if (active.length > 2) {
    return plural(active.length, "filter");
  }

  return active.map(entry => entry.label).join(", ");
}

/** Format an accessible filter label, like "Filters: Sequences and Edited". */
export const filtersLabel = (labels: readonly string[]): string => `Filters: ${andList(labels)}`;
export const showAllTitle = (keys: string): string => `Show all sounds (${keys})`;

// State adjectives for describeFilters(), as in "empty or looping sequences".
const STATE_WORDS: Record<SoundStateName, string> = {
  missing: "missing",
  empty: "empty",
  edited: "edited",
  holds: "holding",
  loops: "looping",
};

const orList = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;

/** Describe filters, like "Showing empty or looping sequences and streams". */
export function describeFilters(types: number): string {
  const kinds: string[] = [];
  const states: string[] = [];
  for (const entry of activeFilters(types)) {
    if (entry.group === "kind") {
      kinds.push(entry.label.toLowerCase());
    } else {
      states.push(STATE_WORDS[entry.id]);
    }
  }

  if (!kinds.length && !states.length) {
    return "Showing all sounds";
  }

  const sounds = kinds.length ? andList(kinds) : "sounds";
  if (!states.length) {
    return `Showing ${sounds}`;
  }

  return `Showing ${orList(states)} ${sounds}`;
}

/**
 * Format a filter's tooltip: what picking the filter does, then its keys in
 * the menu and in the list.
 */
export const filterTitle = (hint: string, digit: number, listKeys: string): string =>
  `${hint}\nPress ${digit} here or ${listKeys} in the list.`;
export const NONE_LIKE_THAT = "None of the archive's sounds is like that";
export const noKind = (kinds: string): string => `The archive has no ${kinds}`;
export const onlyKind = (kinds: string): string => `Show only ${kinds}. Pick more to combine them.`;
export const allAgain = (states: boolean): string => `Show ${states ? "every kind" : "all sounds"} again`;
export const toggleKind = (kinds: string, on: boolean): string => `${on ? "Hide" : "Include"} ${kinds}`;
export const tracksColumnTitle = (shown: boolean): string => `${shown ? "Hide" : "Show"} the Tracks column`;

/** Format a filter's count, adding + while the host is still counting. */
export const filterCount = (value: number, partial: boolean): string => `${count(value)}${partial ? "+" : ""}`;

/**
 * Each state's name and meaning, like "Loops: it repeats until the game
 * stops it". A state icon's tooltip starts with this line.
 */
export const STATE_MEANINGS: Record<SoundStateName, string> = {
  missing: "Missing: what it plays isn't there or can't be read",
  empty: "Empty: it plays nothing at all",
  edited: "Edited since the last save",
  holds: "Holds: its last notes sound until the game stops it",
  loops: "Loops: it repeats until the game stops it",
};

const STATE_SOUNDS: Record<SoundStateName, string> = {
  missing: "missing sounds",
  empty: "empty sounds",
  edited: "edited sounds",
  holds: "sounds that hold",
  loops: "sounds that loop",
};

/** Name states for a sentence, like "edited or missing". */
export const stateNames = (states: readonly SoundStateName[]): string =>
  states.map(state => STATE_LABELS[state].toLowerCase()).join(" or ");

/** Say how clicking a state's icon changes the list's filter. */
export const showOnly = (state: SoundStateName): string => `Click to show only the ${STATE_SOUNDS[state]}`;
export const showAlso = (state: SoundStateName): string => `Click to show the ${STATE_SOUNDS[state]} too`;
export const SHOW_ALL = "Click to show all sounds again";
export const stopShowing = (state: SoundStateName): string => `Click to stop showing the ${STATE_SOUNDS[state]}`;
