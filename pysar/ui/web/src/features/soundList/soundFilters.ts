// Kind and state filters for the sound list and its filter menu.
//
// Filters are bits in the types value sent to the host. SEQ is 1, WAVE is 2 and
// STRM is 4 with state bits above them. Each filter has a fixed digit: 1 to 3
// for kinds and 4 to 8 for states. Zero clears the filters. Digits work in the
// menu and with Option (Alt) anywhere in the list.

import type { ArchiveSummary, SoundStateName, SoundStateSummary } from "../../../shared/archives";
import { keysText } from "../../core/commands/commandTable";
import { ALL_KINDS, STATE_BITS, STATE_LABELS, STATE_ORDER } from "../../core/search/soundSearch";

export type KindId = "SEQ" | "WAVE" | "STRM";

/**
 * One filter of the menu: a sound kind or a sound state. bit is the filter's
 * bit in the types value. digit is the key that toggles the filter.
 */
export type FilterEntry =
  | {
      group: "kind";
      id: KindId;
      bit: number;
      label: string;
      digit: number;
    }
  | {
      group: "state";
      id: SoundStateName;
      bit: number;
      label: string;
      digit: number;
    };

const KIND_ENTRIES: readonly FilterEntry[] = [
  { group: "kind", id: "SEQ", bit: 1, label: "Sequences", digit: 1 },
  { group: "kind", id: "WAVE", bit: 2, label: "Waves", digit: 2 },
  { group: "kind", id: "STRM", bit: 4, label: "Streams", digit: 3 },
];

/** Every filter in menu order, with sound kinds first. */
export const FILTER_ENTRIES: readonly FilterEntry[] = [
  ...KIND_ENTRIES,
  ...STATE_ORDER.map(
    (id, index): FilterEntry => ({
      group: "state",
      id,
      bit: STATE_BITS[id],
      label: STATE_LABELS[id],
      digit: KIND_ENTRIES.length + 1 + index,
    }),
  ),
];
export const KIND_FILTERS = FILTER_ENTRIES.filter(entry => entry.group === "kind");
export const STATE_FILTERS = FILTER_ENTRIES.filter(entry => entry.group === "state");

/** Filter types that show every sound: all kinds and no state filter. */
export const ALL_SOUNDS = ALL_KINDS;

const KIND_COUNTS: Record<KindId, "seq_count" | "wave_count" | "stream_count"> = {
  SEQ: "seq_count",
  WAVE: "wave_count",
  STRM: "stream_count",
};

/** Whether a filter is on. All kinds at once counts as no kind filter. */
export function isOn(types: number, entry: FilterEntry): boolean {
  if (entry.group === "state") {
    return Boolean(types & entry.bit);
  }

  const kinds = types & ALL_KINDS;
  return kinds !== ALL_KINDS && Boolean(kinds & entry.bit);
}

/**
 * Return types with one filter turned on or off.
 *
 * The kind filters are ORed with each other, and so are the state filters.
 * The two groups are ANDed. Picking a kind while every kind shows narrows the
 * list to that kind. Unpicking the last kind shows every kind again.
 */
export function toggle(types: number, entry: FilterEntry): number {
  if (entry.group === "state") {
    return types ^ entry.bit;
  }

  const kinds = types & ALL_KINDS;
  const next = kinds === ALL_KINDS ? entry.bit : kinds ^ entry.bit || ALL_KINDS;
  return (types & ~ALL_KINDS) | next;
}

export function activeFilters(types: number): FilterEntry[] {
  return FILTER_ENTRIES.filter(entry => isOn(types, entry));
}

/**
 * How many sounds a filter matches. A kind's count comes from the archive's
 * summary. A state's count is partial until the host has scanned every sound.
 * It's null while states are missing or the first scan runs
 * (SoundStateSummary.counting).
 */
export function countOf(
  entry: FilterEntry,
  summary: ArchiveSummary,
  states?: SoundStateSummary,
): { count: number | null; partial: boolean } {
  if (entry.group === "kind") {
    return { count: summary[KIND_COUNTS[entry.id]], partial: false };
  }

  if (!states || states.counting) {
    return { count: null, partial: false };
  }

  return { count: states.counts[entry.id] ?? 0, partial: !states.complete };
}

/**
 * Whether a filter can be picked. A filter can't be picked when its final
 * count is 0. A filter that's on can always be turned off.
 */
export function isAvailable(
  entry: FilterEntry,
  types: number,
  summary: ArchiveSummary,
  states?: SoundStateSummary,
): boolean {
  if (isOn(types, entry)) {
    return true;
  }

  const { count, partial } = countOf(entry, summary, states);
  return count === null || partial || count > 0;
}

/** Shortcut action to toggle a filter, clear filters or toggle the menu. */
export type FilterKey = { action: "toggle"; entry: FilterEntry } | { action: "clear" } | { action: "menu" };

/** The keyboard event facts needed by filter shortcuts. */
export interface KeyPress {
  key: string;
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/**
 * The digit of the physical key, or null for other keys. The character typed
 * doesn't count. Option+1 types an inverted exclamation mark on a Mac. French
 * layouts need Shift for digits.
 */
function digitOf(press: KeyPress): number | null {
  const match = /^(?:Digit|Numpad)([0-9])$/.exec(press.code);
  return match ? Number(match[1]) : null;
}

function byDigit(digit: number | null): FilterKey | null {
  if (digit === null) {
    return null;
  }

  if (digit === 0) {
    return { action: "clear" };
  }

  const entry = FILTER_ENTRIES.find(each => each.digit === digit);
  return entry ? { action: "toggle", entry } : null;
}

/**
 * What a key pressed anywhere in the list does to the filters, or null.
 *
 * Option+1 through Option+8 toggle and Option+0 clears. Cmd+Shift+F opens the
 * menu. Other platforms use Alt and Ctrl+Shift+F. AltGr is excluded since
 * Windows reports it as Ctrl+Alt.
 */
export function filterShortcut(press: KeyPress, mac: boolean): FilterKey | null {
  if (press.altKey && !press.ctrlKey && !press.metaKey && !press.shiftKey) {
    return byDigit(digitOf(press));
  }

  const command = mac ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey;
  if (command && press.shiftKey && !press.altKey && press.key.toLowerCase() === "f") {
    return { action: "menu" };
  }

  return null;
}

/**
 * What a key pressed inside the menu does to the filters, or null. Digits
 * work alone or with Option.
 */
export function menuShortcut(press: KeyPress): FilterKey | null {
  if (press.ctrlKey || press.metaKey || press.shiftKey) {
    return null;
  }

  return byDigit(digitOf(press));
}

/** Format a filter shortcut using the platform's modifier notation. */
export function shortcutLabel(digit: number, mac: boolean): string {
  return keysText(`Alt+${digit}`, mac ? "mac" : "windows");
}
