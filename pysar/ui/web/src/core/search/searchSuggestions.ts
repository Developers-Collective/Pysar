import type { SoundFilterOption, SoundFilters, SoundStateName } from "../../../shared/archives";
import {
  type FilterKey,
  KIND_ORDER,
  KIND_WORDS,
  type KindValue,
  type Search,
  type SearchChip,
  STATE_ORDER,
  STATE_WORDS,
} from "./searchTypes";
import { chipsOf, idRange, sameChip, type Token, valueOf } from "./soundSearch";

interface FilterCounts {
  player: number;
  bank: number;
  group: number;
}

/**
 * What suggest() needs to know about the archive. filters is undefined while
 * the host loads the names of the players, banks and groups.
 */
export interface SuggestContext {
  search: Search;
  sounds: number;
  kinds: Record<KindValue, number>;
  states?: { counts: Record<SoundStateName, number>; complete: boolean };
  filters?: SoundFilters;

  /**
   * How many players, banks and groups the archive has. These counts are
   * known before the names load.
   */
  counts: FilterCounts;
}

/** A selectable filter or a note explaining why no values are offered. */
export type Suggestion =
  /** A filter key. Picking it suggests its values next. */
  | { type: "key"; key: FilterKey }
  | {
      type: "value";
      chip: SearchChip;
      count?: number;
    }

  /** A note that cannot be selected. */
  | { type: "note"; note: "loading" | "none" | "id" };

/** The values offered at the caret and how Enter chooses among them. */
export interface Suggestions {
  /** The filter whose values are offered, or null for key suggestions. */
  key: FilterKey | null;
  items: Suggestion[];

  /**
   * Whether Enter picks the first suggestion even when none is highlighted.
   * True for filter values.
   */
  pick: boolean;
}

// Cap named suggestions so large archives do not flood the list.
const SHOWN_NAMES = 50;

const KIND_NAMES: Record<KindValue, string> = { seq: "sequences", wave: "waves", stream: "streams" };
const matches = (value: string, typed: string) => value.toLowerCase().includes(typed);

/** Return filter keys available in the archive, in suggestion order. */
export function offeredKeys(context: SuggestContext): FilterKey[] {
  const keys: FilterKey[] = ["is", "type"];
  if (context.counts.player > 0) {
    keys.push("player");
  }

  if (context.kinds.seq > 0 && context.counts.bank > 0) {
    keys.push("bank");
  }

  if (context.counts.group > 0) {
    keys.push("group");
  }

  keys.push("id");

  return keys;
}

/**
 * Suggest filters for the word at the caret. An empty word offers filter
 * keys. A key followed by a colon offers its matching values. Other words
 * offer keys with that prefix. From two letters on, matching kinds and states
 * are also offered.
 */
export function suggest(word: Token, context: SuggestContext): Suggestions {
  const taken = chipsOf(context.search);
  const free = (item: Suggestion) => item.type !== "value" || !taken.some(each => sameChip(each, item.chip));
  if (!word.key) {
    const keys = keySuggestions(word.raw.toLowerCase(), context);
    return { key: null, items: keys.filter(free), pick: false };
  }

  if (word.key === "id") {
    return idSuggestion(word.value, context);
  }

  const values = valueSuggestions(word.key, word.value.trim().toLowerCase(), context);
  if (!values) {
    return { key: word.key, items: [{ type: "note", note: "loading" }], pick: false };
  }

  const items = values.filter(free);
  if (items.length === 0) {
    return { key: word.key, items: [{ type: "note", note: "none" }], pick: false };
  }

  return { key: word.key, items, pick: true };
}

/**
 * Offer the keys that start with typed. From two letters on, matching kinds
 * and states join them.
 */
function keySuggestions(typed: string, context: SuggestContext): Suggestion[] {
  const items: Suggestion[] = [];
  for (const key of offeredKeys(context)) {
    if (key.startsWith(typed)) {
      items.push({ type: "key", key });
    }
  }

  if (typed.length < 2) {
    return items;
  }

  for (const value of kindValues(context)) {
    if (value.startsWith(typed) || KIND_NAMES[value].startsWith(typed)) {
      items.push(kindItem(value, context));
    }
  }

  for (const value of stateValues(context)) {
    if (value.startsWith(typed)) {
      items.push(stateItem(value, context));
    }
  }

  return items;
}

/** Offer the ID chip for text with the number of sounds in its range. */
function idSuggestion(text: string, context: SuggestContext): Suggestions {
  const value = valueOf("id", text);
  if (value === null) {
    return { key: "id", items: [{ type: "note", note: "id" }], pick: false };
  }

  const [first, last] = idRange(value)!;
  const count = Math.max(0, Math.min(last, context.sounds - 1) - first + 1);

  return { key: "id", items: [{ type: "value", chip: { key: "id", value }, count }], pick: true };
}

/**
 * Offer the values of key that match typed. Return null while the host loads
 * the names of the players, banks and groups.
 */
function valueSuggestions(key: Exclude<FilterKey, "id">, typed: string, context: SuggestContext): Suggestion[] | null {
  if (key === "is") {
    return stateValues(context)
      .filter(value => matches(value, typed) || STATE_WORDS[typed] === value)
      .map(value => stateItem(value, context));
  }

  if (key === "type") {
    return kindValues(context)
      .filter(value => matches(value, typed) || matches(KIND_NAMES[value], typed) || KIND_WORDS[typed] === value)
      .map(value => kindItem(value, context));
  }

  const options = context.filters?.[`${key}s`];
  if (!options) {
    return null;
  }

  return byName(options, typed)
    .slice(0, SHOWN_NAMES)
    .map(option => ({ type: "value", chip: { key, value: option.name }, count: option.count }));
}

/**
 * Return the archive's spelling of a typed value, or null if the archive has
 * no such value. A known value becomes a chip once a space follows it.
 */
export function knownValue(key: FilterKey, value: string, context: Pick<SuggestContext, "filters">): string | null {
  if (key === "is" || key === "type" || key === "id") {
    return valueOf(key, value);
  }

  const name = value.trim().toLowerCase();

  return context.filters?.[`${key}s`].find(option => option.name.toLowerCase() === name)?.name ?? null;
}

function kindValues(context: SuggestContext): KindValue[] {
  return KIND_ORDER.filter(kind => context.kinds[kind] > 0);
}

function stateValues(context: SuggestContext): SoundStateName[] {
  // Once the host has counted all states, hide the states that no sound has.
  return STATE_ORDER.filter(state => !context.states || !context.states.complete || context.states.counts[state] > 0);
}

function kindItem(value: KindValue, context: SuggestContext): Suggestion {
  return { type: "value", chip: { key: "type", value }, count: context.kinds[value] };
}

function stateItem(value: SoundStateName, context: SuggestContext): Suggestion {
  return { type: "value", chip: { key: "is", value }, count: context.states?.counts[value] };
}

/** Return names containing typed, with prefix matches first. */
function byName(options: readonly SoundFilterOption[], typed: string): SoundFilterOption[] {
  if (!typed) {
    return [...options];
  }

  const starting: SoundFilterOption[] = [];
  const inside: SoundFilterOption[] = [];
  for (const option of options) {
    const name = option.name.toLowerCase();
    if (name.startsWith(typed)) {
      starting.push(option);
    } else if (name.includes(typed)) {
      inside.push(option);
    }
  }

  return [...starting, ...inside];
}
