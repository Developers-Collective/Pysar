import type { SoundFilterOption, SoundFilters, SoundQuery, SoundRow, SoundStateName } from "../../shared/archives";

// Search syntax for the search field (shell/ArchiveSearch.tsx), Discord-style.
//
// Plain words match names and numbers. key:value chips filter, like is:loops or id:100-200.
// Chips with the same key are ORed and different keys are ANDed.
//
// Each chip lives in one place so the filter menu and the field always agree:
// - is: and type: are bits of the list's types, the same bits SoundTypeFilters sets. Kinds
//   come first (none set means all) and the states above them (soundStates.tsx).
// - player/bank/group/id chips prefix the tab's query text, as in
//   `player:PL_BGM id:100-200 earth`. Values with spaces or quotes are quoted. Words that would
//   parse as a chip get a leading backslash.
// src/desktop.ts sends both to the host as one SoundQuery (soundQuery()).

export type FilterKey = "is" | "type" | "player" | "bank" | "group" | "id";
/** A chip with its canonical value, like is:loops or a player name */
export interface SearchChip { key: FilterKey; value: string }
/** A tab's search. query holds the name and id chips then the words. */
export interface Search { query: string; types: number }
export type KindValue = "seq" | "wave" | "stream";

// Chip keys stored in the query text. The rest live in types.
const QUERY_KEYS = new Set<FilterKey>(["player", "bank", "group", "id"]);
export const ALL_KINDS = 7;
/** Kind bits in types and their host names */
export const KINDS: Record<KindValue, { bit: number; kind: "SEQ" | "WAVE" | "STRM" }> = {
  seq: { bit: 1, kind: "SEQ" }, wave: { bit: 2, kind: "WAVE" }, stream: { bit: 4, kind: "STRM" },
};
export const KIND_ORDER: readonly KindValue[] = ["seq", "wave", "stream"];
/** States, most important first. Their bits sit above the kinds' (pysar/ui/archives/sound_states.py). */
export const STATE_ORDER: readonly SoundStateName[] = ["missing", "empty", "edited", "holds", "loops"];
export const STATE_BITS: Record<SoundStateName, number> = { loops: 8, holds: 16, edited: 32, missing: 64, empty: 128 };
export const ALL_STATE_BITS = 248;
export const STATE_LABELS: Record<SoundStateName, string> = { missing: "Missing", empty: "Empty", edited: "Edited", holds: "Holds", loops: "Loops" };

/** Whether the row has any of the filtered states. True when no state is filtered. */
export function hasStateOf(sound: Pick<SoundRow, "states" | "empty">, types: number): boolean {
  const states = types & ALL_STATE_BITS;
  if (!states) return true;
  const own = { ...sound.states, ...(sound.empty ? { empty: sound.empty } : {}) };
  return (Object.keys(own) as SoundStateName[]).some(state => states & (STATE_BITS[state] ?? 0));
}
// Typed aliases for kinds and states.
const KIND_WORDS: Record<string, KindValue> = {
  seq: "seq", seqs: "seq", sequence: "seq", sequences: "seq", sseq: "seq", wave: "wave", waves: "wave", wav: "wave",
  stream: "stream", streams: "stream", strm: "stream", stm: "stream",
};
const STATE_WORDS: Record<string, SoundStateName> = {
  loops: "loops", loop: "loops", looping: "loops", holds: "holds", hold: "holds", held: "holds", edited: "edited",
  edit: "edited", changed: "edited", missing: "missing", empty: "empty", silent: "empty",
};
// Longest chip value the host accepts.
const NAME_LIMIT = 256;
const KEY = /^(is|type|player|bank|group|id):/i;

/** The canonical value, or null if the key doesn't take it */
export function valueOf(key: FilterKey, value: string): string | null {
  const word = value.trim().toLowerCase();
  if (key === "is") return STATE_WORDS[word] ?? null;
  if (key === "type") return KIND_WORDS[word] ?? null;
  if (key === "id") {
    const range = idRange(value);
    return range && (range[1] === Infinity ? `${range[0]}-` : range[0] === range[1] ? `${range[0]}` : `${range[0]}-${range[1]}`);
  }
  const name = value.trim();
  return name && name.length <= NAME_LIMIT ? name : null;
}

/** [first, last] for an id: value. Accepts 12, 100-200 (also 200-100, 100–200 and 100..200)
    and 5000- for everything from 5000 on. null for anything else. */
export function idRange(value: string): [number, number] | null {
  const match = /^\s*(\d{1,9})\s*(?:(-|–|\.\.)\s*(\d{1,9})?)?\s*$/.exec(value);
  if (!match) return null;
  const first = Number(match[1]);
  if (!match[2]) return [first, first];
  if (match[3] === undefined) return [first, Infinity];
  const last = Number(match[3]);
  return first <= last ? [first, last] : [last, first];
}

export function writeChip(chip: SearchChip): string {
  return /^[^\s"\\]+$/.test(chip.value) ? `${chip.key}:${chip.value}` : `${chip.key}:"${chip.value.replace(/["\\]/g, "\\$&")}"`;
}

/** Inverse of serializeQuery() */
export function parseQuery(query: string): { chips: SearchChip[]; text: string } {
  const chips: SearchChip[] = [];
  let at = 0;
  while (at < query.length) {
    const match = /^(player|bank|group|id):/i.exec(query.slice(at));
    if (!match) break;
    const key = match[1]!.toLowerCase() as FilterKey;
    const read = readValue(query, at + match[0].length);
    const value = read && valueOf(key, read.value);
    if (!read || value === null || (read.end < query.length && query[read.end] !== " ")) break;
    chips.push({ key, value });
    at = read.end + 1;
  }
  // Strip the backslash that escapes chip-like words.
  const text = query.slice(Math.min(at, query.length));
  return { chips, text: text.startsWith("\\") ? text.slice(1) : text };
}

/** Chips first, then the words. Chip-like words get a leading backslash. */
export function serializeQuery(chips: readonly SearchChip[], text: string): string {
  const written = chips.filter(chip => QUERY_KEYS.has(chip.key)).map(writeChip);
  const words = /^(player|bank|group|id):/i.test(text) || text.startsWith("\\") ? `\\${text}` : text;
  return written.length ? `${written.join(" ")}${words ? ` ${words}` : ""}` : words;
}

/** A value after its key: quoted ("..." with \" and \\) or up to the next space */
function readValue(query: string, at: number): { value: string; end: number } | null {
  if (query[at] !== '"') {
    const end = query.slice(at).search(/\s/);
    return { value: query.slice(at, end < 0 ? query.length : at + end), end: end < 0 ? query.length : at + end };
  }
  let value = "";
  for (let index = at + 1; index < query.length; index++) {
    const char = query[index]!;
    if (char === "\\" && index + 1 < query.length) value += query[++index];
    else if (char === '"') return { value, end: index + 1 };
    else value += char;
  }
  return null;
}

/** Chips for types: the kinds unless all are on, then the states */
export function typeChips(types: number): SearchChip[] {
  const kinds = types & ALL_KINDS;
  return [
    ...(kinds === ALL_KINDS ? [] : KIND_ORDER.filter(kind => kinds & KINDS[kind].bit).map(value => ({ key: "type" as const, value }))),
    ...STATE_ORDER.filter(state => types & STATE_BITS[state]).map(value => ({ key: "is" as const, value })),
  ];
}

export function chipsOf(search: Search): SearchChip[] {
  return [...typeChips(search.types), ...parseQuery(search.query).chips];
}

const same = (a: SearchChip, b: SearchChip) => a.key === b.key && a.value.toLowerCase() === b.value.toLowerCase();

/** Adds a chip, or removes it with on false. text replaces the words if given. Kind and state
    chips go to types, and removing the last kind means all kinds again. */
export function withChip(search: Search, chip: SearchChip, on: boolean, text?: string): Search {
  const { chips, text: words } = parseQuery(search.query);
  let { types } = search;
  let kept = chips;
  if (chip.key === "type") {
    const bit = KINDS[chip.value as KindValue]?.bit ?? 0;
    const kinds = types & ALL_KINDS;
    const next = on ? (kinds === ALL_KINDS ? bit : kinds | bit) : kinds === ALL_KINDS ? kinds : (kinds & ~bit) || ALL_KINDS;
    types = (types & ~ALL_KINDS) | next;
  } else if (chip.key === "is") {
    const bit = STATE_BITS[chip.value as SoundStateName] ?? 0;
    types = on ? types | bit : types & ~bit;
  } else {
    kept = chips.filter(each => !same(each, chip));
    if (on) kept = [...kept, chip];
  }
  return { query: serializeQuery(kept, text ?? words), types };
}

export function withWords(search: Search, text: string): Search {
  return { query: serializeQuery(parseQuery(search.query).chips, text), types: search.types };
}

/** Applies asked's chips to query, like a view's player:PL_BGM (src/views/viewActions.ts).
    They replace chips with the same keys and query's words stay. */
export function withChipsOf(query: string, asked: string): string {
  const { chips, text } = parseQuery(query);
  const given = parseQuery(asked.trim()).chips;
  const keys = new Set(given.map(chip => chip.key));
  return serializeQuery([...chips.filter(chip => !keys.has(chip.key)), ...given], text);
}

export const CLEARED: Search = { query: "", types: ALL_KINDS };

/** The query sent to desktop.getSoundPage */
export function soundQuery(query: string, types = ALL_KINDS): SoundQuery {
  const { chips, text } = parseQuery(query.trim());
  const found: SoundQuery = { text: text.trim() };
  const kinds = types & ALL_KINDS;
  if (kinds !== ALL_KINDS) found.kinds = KIND_ORDER.filter(kind => kinds & KINDS[kind].bit).map(kind => KINDS[kind].kind);
  const states = STATE_ORDER.filter(state => types & STATE_BITS[state]);
  if (states.length) found.states = states;
  for (const key of ["player", "bank", "group"] as const) {
    const names = chips.filter(chip => chip.key === key).map(chip => chip.value);
    if (names.length) found[`${key}s`] = names;
  }
  const ids = chips.filter(chip => chip.key === "id").map(chip => idRange(chip.value)!)
    .map(([first, last]): [number, number] => [first, last === Infinity ? 2 ** 31 - 1 : last]);
  if (ids.length) found.ids = ids;
  return found;
}

/** The parts of a query a row can be checked against locally (hiddenBy() in revealSound.ts):
    words and id ranges. Only the host knows players, banks and groups. */
export function rowSearch(query: string): { text: string; ids: [number, number][] } {
  const { chips, text } = parseQuery(query.trim());
  return { text: text.trim(), ids: chips.filter(chip => chip.key === "id").map(chip => idRange(chip.value)!) };
}

/** A word of the field's text. key and value are set when it starts with a filter key, like
    player:PL_B or a bare player:. */
export interface Token { start: number; end: number; raw: string; key: FilterKey | null; value: string }

/** Splits the text into words, keeping quoted ones whole */
export function tokens(text: string): Token[] {
  const found: Token[] = [];
  let index = 0;
  while (index < text.length) {
    if (/\s/.test(text[index]!)) { index++; continue; }
    const start = index;
    let quoted = false;
    while (index < text.length && (quoted || !/\s/.test(text[index]!))) {
      if (text[index] === "\\" && quoted) index++;
      else if (text[index] === '"') quoted = !quoted;
      index++;
    }
    found.push(token(text.slice(start, index), start));
  }
  return found;
}

function token(raw: string, start: number): Token {
  const match = KEY.exec(raw);
  if (!match) return { start, end: start + raw.length, raw, key: null, value: raw };
  let value = raw.slice(match[0].length);
  // An unclosed quote yields what's typed so far.
  if (value.startsWith('"')) value = readValue(value, 0)?.value ?? value.slice(1).replace(/\\(.)/g, "$1");
  return { start, end: start + raw.length, raw, key: match[1]!.toLowerCase() as FilterKey, value };
}

/** The word at or just before the caret. An empty token between words. */
export function tokenAt(text: string, caret: number): Token {
  return tokens(text).find(each => each.start <= caret && caret <= each.end) ?? { start: caret, end: caret, raw: "", key: null, value: "" };
}

/** Removes a word and one adjacent space */
export function without(text: string, word: Pick<Token, "start" | "end">): { text: string; caret: number } {
  let { start, end } = word;
  if (text[end] === " ") end++;
  else if (start > 0 && text[start - 1] === " ") start--;
  return { text: text.slice(0, start) + text.slice(end), caret: start };
}

/** The text the list searches for. Leaves out a filter still being typed at the caret. */
export function searchedText(text: string, caret: number | null): string {
  if (caret === null) return text;
  const typing = tokenAt(text, caret);
  return typing.key ? without(text, typing).text : text;
}

/** Turns complete filter words into chips and removes them from the text. The word at the
    caret is skipped unless caret is null. known returns a name's canonical spelling, or null
    if the archive has no such name. */
export function takeChips(text: string, caret: number | null, known: (key: FilterKey, value: string) => string | null,
): { chips: SearchChip[]; text: string; caret: number | null } {
  const chips: SearchChip[] = [];
  let rest = text;
  let at = caret;
  // Work backwards so earlier offsets stay valid.
  for (const word of tokens(text).reverse()) {
    if (!word.key || (caret !== null && word.start <= caret && caret <= word.end)) continue;
    const value = known(word.key, word.value);
    if (value === null) continue;
    chips.unshift({ key: word.key, value });
    const cut = without(rest, word);
    const removed = rest.length - cut.text.length;
    rest = cut.text;
    if (at !== null && at > cut.caret) at = Math.max(cut.caret, at - removed);
  }
  return { chips, text: rest, caret: at };
}

/** Archive facts for suggestions. The filter names are undefined while loading. */
export interface SuggestContext {
  search: Search;
  sounds: number;
  kinds: Record<KindValue, number>;
  states?: { counts: Record<SoundStateName, number>; complete: boolean };
  filters?: SoundFilters;
  /** Counts known before the names load */
  counts: { player: number; bank: number; group: number };
}

export type Suggestion =
  /** A filter key. Picking it suggests its values next. */
  | { type: "key"; key: FilterKey }
  | { type: "value"; chip: SearchChip; count?: number }
  /** A non-pickable note */
  | { type: "note"; note: "loading" | "none" | "id" };

export interface Suggestions {
  /** The filter whose values these are, or null for key suggestions */
  key: FilterKey | null;
  items: Suggestion[];
  /** Enter picks the first suggestion without highlighting it. Set for filter values. */
  pick: boolean;
}

/** Most player, bank or group names shown at once */
const SHOWN_NAMES = 50;

/** Keys the archive has values for, in suggestion order */
export function offeredKeys(context: SuggestContext): FilterKey[] {
  return (["is", "type", "player", "bank", "group", "id"] as const).filter(key => key === "bank" ? context.kinds.seq > 0 && context.counts.bank > 0
    : key === "group" ? context.counts.group > 0 : key === "player" ? context.counts.player > 0 : true);
}

/** Suggestions for the word at the caret. An empty word gets the keys. After a key come its
    matching values. Other words get the keys, states and kinds they start. */
export function suggest(word: Token, context: SuggestContext): Suggestions {
  const taken = chipsOf(context.search);
  const free = (chip: SearchChip) => !taken.some(each => same(each, chip));
  if (!word.key) {
    const typed = word.raw.toLowerCase();
    const keys = offeredKeys(context);
    if (!typed) return { key: null, items: keys.map(key => ({ type: "key", key })), pick: false };
    const items: Suggestion[] = keys.filter(key => key.startsWith(typed)).map(key => ({ type: "key", key }));
    if (typed.length >= 2) {
      for (const value of kindValues(context)) if (value.startsWith(typed) || KIND_NAMES[value].startsWith(typed)) items.push(kindItem(value, context));
      for (const value of stateValues(context)) if (value.startsWith(typed)) items.push(stateItem(value, context));
    }
    return { key: null, items: items.filter(item => item.type !== "value" || free(item.chip)), pick: false };
  }
  const typed = word.value.trim().toLowerCase();
  let items: Suggestion[];
  if (word.key === "is") {
    items = stateValues(context).filter(value => matches(value, typed) || STATE_WORDS[typed] === value).map(value => stateItem(value, context));
  } else if (word.key === "type") {
    items = kindValues(context).filter(value => matches(value, typed) || matches(KIND_NAMES[value], typed) || KIND_WORDS[typed] === value)
      .map(value => kindItem(value, context));
  } else if (word.key === "id") {
    const value = valueOf("id", word.value);
    const range = value === null ? null : idRange(value)!;
    const count = range ? Math.max(0, Math.min(range[1], context.sounds - 1) - range[0] + 1) : 0;
    return { key: "id", items: value === null ? [{ type: "note", note: "id" }] : [{ type: "value", chip: { key: "id", value }, count }], pick: value !== null };
  } else {
    const options = context.filters?.[`${word.key}s`];
    if (!options) return { key: word.key, items: [{ type: "note", note: "loading" }], pick: false };
    items = byName(options, typed).slice(0, SHOWN_NAMES).map(option => ({ type: "value", chip: { key: word.key!, value: option.name }, count: option.count }));
  }
  items = items.filter(item => item.type !== "value" || free(item.chip));
  return { key: word.key, items: items.length ? items : [{ type: "note", note: "none" }], pick: items.length > 0 };
}

/** The archive's spelling of a typed value, or null if it has none. A known value becomes a
    chip once followed by a space. */
export function knownValue(key: FilterKey, value: string, context: Pick<SuggestContext, "filters">): string | null {
  if (key === "is" || key === "type" || key === "id") return valueOf(key, value);
  const name = value.trim().toLowerCase();
  return context.filters?.[`${key}s`].find(option => option.name.toLowerCase() === name)?.name ?? null;
}

const KIND_NAMES: Record<KindValue, string> = { seq: "sequences", wave: "waves", stream: "streams" };
const matches = (value: string, typed: string) => value.toLowerCase().includes(typed);

function kindValues(context: SuggestContext): KindValue[] { return KIND_ORDER.filter(kind => context.kinds[kind] > 0); }
function stateValues(context: SuggestContext): SoundStateName[] {
  // Hide states no sound has once the host has counted them all.
  return STATE_ORDER.filter(state => !context.states || !context.states.complete || context.states.counts[state] > 0);
}
function kindItem(value: KindValue, context: SuggestContext): Suggestion {
  return { type: "value", chip: { key: "type", value }, count: context.kinds[value] };
}
function stateItem(value: SoundStateName, context: SuggestContext): Suggestion {
  return { type: "value", chip: { key: "is", value }, count: context.states?.counts[value] };
}

/** Names containing typed, prefix matches first */
function byName(options: readonly SoundFilterOption[], typed: string): SoundFilterOption[] {
  if (!typed) return [...options];
  const starting: SoundFilterOption[] = [];
  const inside: SoundFilterOption[] = [];
  for (const option of options) {
    const name = option.name.toLowerCase();
    if (name.startsWith(typed)) starting.push(option);
    else if (name.includes(typed)) inside.push(option);
  }
  return [...starting, ...inside];
}
