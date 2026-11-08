import type { ArchiveSummary, SoundStateName, SoundStateSummary } from "../../shared/archives";
import { ALL_KINDS, STATE_BITS, STATE_LABELS, STATE_ORDER } from "./soundSearch";

// Kind and state filters for the sound list (SoundTypeFilters.tsx).
//
// Filters are bits of the list's types value as desktop.getSoundPage takes it. The kinds are
// SEQ 1, WAVE 2 and STRM 4 with the state bits above them (soundSearch.ts). Each filter has a
// fixed digit. 1-3 are the kinds and 4-8 the states, and 0 clears. Digits work in the menu, and
// with ⌥ (Alt) anywhere in the list.

export type KindId = "SEQ" | "WAVE" | "STRM";
export type FilterEntry =
  | { group: "kind"; id: KindId; bit: number; label: string; digit: number }
  | { group: "state"; id: SoundStateName; bit: number; label: string; digit: number };

const KIND_ENTRIES: readonly FilterEntry[] = [
  { group: "kind", id: "SEQ", bit: 1, label: "Sequences", digit: 1 },
  { group: "kind", id: "WAVE", bit: 2, label: "Waves", digit: 2 },
  { group: "kind", id: "STRM", bit: 4, label: "Streams", digit: 3 },
];
/** Every filter in menu order, kinds first */
export const FILTER_ENTRIES: readonly FilterEntry[] = [
  ...KIND_ENTRIES,
  ...STATE_ORDER.map((id, index): FilterEntry => ({ group: "state", id, bit: STATE_BITS[id], label: STATE_LABELS[id], digit: KIND_ENTRIES.length + 1 + index })),
];
export const KIND_FILTERS = FILTER_ENTRIES.filter(entry => entry.group === "kind");
export const STATE_FILTERS = FILTER_ENTRIES.filter(entry => entry.group === "state");

/** No kind or state filter */
export const ALL_SOUNDS = ALL_KINDS;

/** Whether a filter is on. All kinds at once counts as no kind filter. */
export function isOn(types: number, entry: FilterEntry): boolean {
  if (entry.group === "state") return Boolean(types & entry.bit);
  const kinds = types & ALL_KINDS;
  return kinds !== ALL_KINDS && Boolean(kinds & entry.bit);
}

/** Toggles one filter. Within kinds or within states the filters are ORed, and the two groups
    are ANDed. Picking a kind while all show narrows to that kind. Unpicking the last kind shows
    all again. */
export function toggle(types: number, entry: FilterEntry): number {
  if (entry.group === "state") return types ^ entry.bit;
  const kinds = types & ALL_KINDS;
  const next = kinds === ALL_KINDS ? entry.bit : (kinds ^ entry.bit) || ALL_KINDS;
  return (types & ~ALL_KINDS) | next;
}

export function activeFilters(types: number): FilterEntry[] {
  return FILTER_ENTRIES.filter(entry => isOn(types, entry));
}

/** How many sounds a filter matches. Kinds come from the summary. State counts are partial
    until the host has scanned every sound, and null during the first count
    (SoundStateSummary.counting). */
export function countOf(entry: FilterEntry, summary: ArchiveSummary, states?: SoundStateSummary): { count: number | null; partial: boolean } {
  if (entry.group === "kind") {
    const count = entry.id === "SEQ" ? summary.seq_count : entry.id === "WAVE" ? summary.wave_count : summary.stream_count;
    return { count, partial: false };
  }
  if (!states || states.counting) return { count: null, partial: false };
  return { count: states.counts[entry.id] ?? 0, partial: !states.complete };
}

/** False for a kind or state with no sounds once that's certain. A filter that's on can always
    be turned off. */
export function isAvailable(entry: FilterEntry, types: number, summary: ArchiveSummary, states?: SoundStateSummary): boolean {
  if (isOn(types, entry)) return true;
  const { count, partial } = countOf(entry, summary, states);
  return count === null || partial || count > 0;
}

/** The button label. Either "Filter", the one or two picked or a count. */
export function filterLabel(types: number): string {
  const active = activeFilters(types);
  if (!active.length) return "Filter";
  return active.length <= 2 ? active.map(entry => entry.label).join(", ") : `${active.length} filters`;
}

// State adjectives for describeFilters(), as in "empty or looping sequences"
const STATE_WORDS: Record<SoundStateName, string> = { missing: "missing", empty: "empty", edited: "edited", holds: "holding", loops: "looping" };

/** Like "Showing empty or looping sequences and streams" */
export function describeFilters(types: number): string {
  const active = activeFilters(types);
  if (!active.length) return "Showing all sounds";
  const kinds = active.filter(entry => entry.group === "kind").map(entry => entry.label.toLowerCase());
  const states = active.filter(entry => entry.group === "state").map(entry => STATE_WORDS[entry.id as SoundStateName]);
  return `Showing ${[words(states, "or"), kinds.length ? words(kinds, "and") : "sounds"].filter(Boolean).join(" ")}`;
}

function words(list: string[], join: string): string {
  return list.length > 1 ? `${list.slice(0, -1).join(", ")} ${join} ${list[list.length - 1]}` : list[0] ?? "";
}

/** A filter key's action: toggle a filter, clear all or toggle the menu */
export type FilterKey = { action: "toggle"; entry: FilterEntry } | { action: "clear" } | { action: "menu" };
export interface KeyPress { key: string; code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }

/** The digit by physical key, not by the character typed. ⌥1 types ¡ on a Mac and French
    layouts need Shift for digits. */
function digitOf(press: KeyPress): number | null {
  const match = /^(?:Digit|Numpad)([0-9])$/.exec(press.code);
  return match ? Number(match[1]) : null;
}

function byDigit(digit: number | null): FilterKey | null {
  if (digit === null) return null;
  if (digit === 0) return { action: "clear" };
  const entry = FILTER_ENTRIES.find(each => each.digit === digit);
  return entry ? { action: "toggle", entry } : null;
}

/** Filter keys anywhere in the list. ⌥1-⌥8 toggle and ⌥0 clears. ⌘⇧F opens the menu. Other
    platforms use Alt and Ctrl+Shift+F. AltGr is excluded since Windows reports it as Ctrl+Alt. */
export function filterShortcut(press: KeyPress, mac: boolean): FilterKey | null {
  if (press.altKey && !press.ctrlKey && !press.metaKey && !press.shiftKey) return byDigit(digitOf(press));
  const command = mac ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey;
  if (command && press.shiftKey && !press.altKey && press.key.toLowerCase() === "f") return { action: "menu" };
  return null;
}

/** Filter keys inside the menu: digits alone or with ⌥ */
export function menuShortcut(press: KeyPress): FilterKey | null {
  if (press.ctrlKey || press.metaKey || press.shiftKey) return null;
  return byDigit(digitOf(press));
}

export function shortcutLabel(digit: number, mac: boolean): string {
  return mac ? `⌥${digit}` : `Alt+${digit}`;
}
