import type { SoundQuery, SoundRow } from "../../../shared/archives";
import {
  ALL_KINDS,
  ALL_STATE_BITS,
  type FilterKey,
  KIND_ORDER,
  KIND_WORDS,
  KINDS,
  QUERY_KEYS,
  type Search,
  type SearchChip,
  STATE_BITS,
  STATE_ORDER,
  STATE_WORDS,
} from "./searchTypes";

export {
  ALL_KINDS,
  ALL_STATE_BITS,
  type FilterKey,
  KIND_ORDER,
  KINDS,
  type KindValue,
  type Search,
  type SearchChip,
  STATE_BITS,
  STATE_LABELS,
  STATE_ORDER,
} from "./searchTypes";

// Longest chip value the host accepts, in characters.
const NAME_LIMIT = 256;

const CHIP_KEY = /^(is|type|player|bank|group|id):/i;
const QUERY_CHIP = /^(player|bank|group|id):/i;
const PLAIN_VALUE = /^[^\s"\\]+$/;

/**
 * Return whether a row has any of the states that the bits in types filter
 * for. True when types filters for no state.
 */
export function hasStateOf(sound: Pick<SoundRow, "states" | "empty">, types: number): boolean {
  const wanted = types & ALL_STATE_BITS;
  if (!wanted) {
    return true;
  }

  const states = new Set(Object.keys(sound.states ?? {}));
  if (sound.empty) {
    states.add("empty");
  }

  return STATE_ORDER.some(state => states.has(state) && (wanted & STATE_BITS[state]) !== 0);
}

/** Normalize a chip value, like "looping" to "loops", or return null. */
export function valueOf(key: FilterKey, value: string): string | null {
  return chipOf(key, value)?.value ?? null;
}

/**
 * Build a chip from a filter key and a typed value, like is:loops from "is"
 * and "Looping". Return null when the key doesn't accept the value.
 */
export function chipOf(key: FilterKey, value: string): SearchChip | null {
  const word = value.trim().toLowerCase();
  if (key === "is") {
    const state = STATE_WORDS[word];
    return state ? { key, value: state } : null;
  }

  if (key === "type") {
    const kind = KIND_WORDS[word];
    return kind ? { key, value: kind } : null;
  }

  if (key === "id") {
    const range = idRange(value);
    if (!range) {
      return null;
    }

    const [first, last] = range;
    if (last === Infinity) {
      return { key, value: `${first}-` };
    }

    return { key, value: first === last ? `${first}` : `${first}-${last}` };
  }

  const name = value.trim();

  return name && name.length <= NAME_LIMIT ? { key, value: name } : null;
}

/**
 * Return the IDs that the value of an id: chip covers, as [first, last].
 *
 * "12" gives [12, 12] and "100-200" gives [100, 200]. The range may also be
 * written 200-100 or 100..200, or with an en dash between the endpoints.
 * "5000-" covers every ID from 5000 on. Its last is Infinity. Anything else
 * gives null.
 */
export function idRange(value: string): [number, number] | null {
  const match = /^\s*(\d{1,9})\s*(?:(-|–|\.\.)\s*(\d{1,9})?)?\s*$/.exec(value);
  if (!match) {
    return null;
  }

  const first = Number(match[1]);
  if (!match[2]) {
    return [first, first];
  }

  if (match[3] === undefined) {
    return [first, Infinity];
  }

  const last = Number(match[3]);

  return first <= last ? [first, last] : [last, first];
}

/** Write a chip as query text, like player:PL_BGM or player:"PL BGM". */
export function writeChip(chip: SearchChip): string {
  if (PLAIN_VALUE.test(chip.value)) {
    return `${chip.key}:${chip.value}`;
  }

  const escaped = chip.value.replace(/["\\]/g, "\\$&");

  return `${chip.key}:"${escaped}"`;
}

/** Split query text into chips and words, the inverse of serializeQuery(). */
export function parseQuery(query: string): { chips: SearchChip[]; text: string } {
  const chips: SearchChip[] = [];
  let at = 0;
  while (at < query.length) {
    const match = QUERY_CHIP.exec(query.slice(at));
    if (!match) {
      break;
    }

    const key = match[1]!.toLowerCase() as FilterKey;
    const read = readValue(query, at + match[0].length);
    const chip = read && chipOf(key, read.value);
    if (!read || !chip || (read.end < query.length && query[read.end] !== " ")) {
      break;
    }

    chips.push(chip);
    at = read.end + 1;
  }

  // Strip the backslash that escapes chip-like words.
  const text = query.slice(Math.min(at, query.length));

  return { chips, text: text.startsWith("\\") ? text.slice(1) : text };
}

/**
 * Write chips and words as query text, like player:PL_BGM jump. Words that
 * look like a chip get a backslash. Kind and state chips live in types.
 */
export function serializeQuery(chips: readonly SearchChip[], text: string): string {
  const parts = chips.filter(chip => QUERY_KEYS.has(chip.key)).map(writeChip);
  const chipLike = QUERY_CHIP.test(text) || text.startsWith("\\");
  const words = chipLike ? `\\${text}` : text;
  if (words) {
    parts.push(words);
  }

  return parts.join(" ");
}

/**
 * Read the chip value at index at. A quoted value ends at its closing quote
 * and may escape \" and \\. Others end at a space. An open quote gives null.
 */
function readValue(query: string, at: number): { value: string; end: number } | null {
  if (query[at] !== '"') {
    const space = query.slice(at).search(/\s/);
    const end = space < 0 ? query.length : at + space;

    return { value: query.slice(at, end), end };
  }

  let value = "";
  for (let index = at + 1; index < query.length; index++) {
    const char = query[index]!;
    if (char === "\\" && index + 1 < query.length) {
      value += query[++index];
    } else if (char === '"') {
      return { value, end: index + 1 };
    } else {
      value += char;
    }
  }

  return null;
}

/** Return selected kind and state chips, omitting kinds when all are on. */
export function typeChips(types: number): SearchChip[] {
  const chips: SearchChip[] = [];
  const kinds = types & ALL_KINDS;
  if (kinds !== ALL_KINDS) {
    for (const kind of KIND_ORDER) {
      if (kinds & KINDS[kind].bit) {
        chips.push({ key: "type", value: kind });
      }
    }
  }

  for (const state of STATE_ORDER) {
    if (types & STATE_BITS[state]) {
      chips.push({ key: "is", value: state });
    }
  }

  return chips;
}

/** Return a search's chips: kinds and states, then the query's chips. */
export function chipsOf(search: Search): SearchChip[] {
  return [...typeChips(search.types), ...parseQuery(search.query).chips];
}

/** Compare two chips. Case doesn't matter, even in archive names. */
export const sameChip = (a: SearchChip, b: SearchChip): boolean =>
  a.key === b.key && a.value.toLowerCase() === b.value.toLowerCase();

/**
 * Turn one kind bit on or off in kinds. While every kind is on, turning one on
 * leaves only that kind. Turning off the last kind turns all kinds back on.
 */
function toggledKinds(kinds: number, bit: number, on: boolean): number {
  if (kinds === ALL_KINDS) {
    return on ? bit : kinds;
  }

  if (on) {
    return kinds | bit;
  }

  return kinds & ~bit || ALL_KINDS;
}

/**
 * Return the search with chip added, or removed when on is false. Pass text
 * to replace the search's words too.
 *
 * Kind and state chips change types. Removing the last kind chip turns all
 * kinds back on.
 */
export function withChip(search: Search, chip: SearchChip, on: boolean, text?: string): Search {
  const { chips, text: words } = parseQuery(search.query);
  let { types } = search;
  let kept = chips;
  if (chip.key === "type") {
    types = (types & ~ALL_KINDS) | toggledKinds(types & ALL_KINDS, KINDS[chip.value].bit, on);
  } else if (chip.key === "is") {
    const bit = STATE_BITS[chip.value];
    types = on ? types | bit : types & ~bit;
  } else {
    kept = chips.filter(each => !sameChip(each, chip));
    if (on) {
      kept = [...kept, chip];
    }
  }

  return { query: serializeQuery(kept, text ?? words), types };
}

/** Replace the words of a search and keep its chips. */
export function withWords(search: Search, text: string): Search {
  return { query: serializeQuery(parseQuery(search.query).chips, text), types: search.types };
}

/**
 * Add the chips of asked to query, and return the new query text.
 *
 * A chip in asked replaces chips with the same key in query. For example,
 * player:PL_BGM replaces existing player chips. The search words stay.
 */
export function withChipsOf(query: string, asked: string): string {
  const { chips, text } = parseQuery(query);
  const given = parseQuery(asked.trim()).chips;
  const keys = new Set(given.map(chip => chip.key));

  return serializeQuery([...chips.filter(chip => !keys.has(chip.key)), ...given], text);
}

export const CLEARED: Search = { query: "", types: ALL_KINDS };

function idRangesOf(chips: readonly SearchChip[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const chip of chips) {
    if (chip.key !== "id") {
      continue;
    }

    const range = idRange(chip.value);
    if (range) {
      ranges.push(range);
    }
  }

  return ranges;
}

/** Convert search text and filter bits to a host sound query. */
export function soundQuery(query: string, types = ALL_KINDS): SoundQuery {
  const { chips, text } = parseQuery(query.trim());
  const found: SoundQuery = { text: text.trim() };
  const kinds = types & ALL_KINDS;
  if (kinds !== ALL_KINDS) {
    found.kinds = KIND_ORDER.filter(kind => kinds & KINDS[kind].bit).map(kind => KINDS[kind].kind);
  }

  const states = STATE_ORDER.filter(state => types & STATE_BITS[state]);
  if (states.length) {
    found.states = states;
  }

  for (const key of ["player", "bank", "group"] as const) {
    const names = chips.filter(chip => chip.key === key).map(chip => chip.value);
    if (names.length) {
      found[`${key}s`] = names;
    }
  }

  // JSON can't carry Infinity. An open range ends at the largest 32-bit int.
  const ids = idRangesOf(chips).map(([first, last]): [number, number] => [first, Math.min(last, 2 ** 31 - 1)]);
  if (ids.length) {
    found.ids = ids;
  }

  return found;
}

/**
 * Return the parts of a query that the page can check a row against without
 * the host: the words and the ID ranges. Only the host knows a sound's player,
 * bank and group.
 */
export function rowSearch(query: string): { text: string; ids: [number, number][] } {
  const { chips, text } = parseQuery(query.trim());

  return { text: text.trim(), ids: idRangesOf(chips) };
}

/**
 * A word of the search field's text and its offsets. When the word starts
 * with a filter key like player:PL_B or a bare player:, key is that key and
 * value is the rest. Otherwise key is null and value is the whole word.
 */
export interface Token {
  start: number;
  end: number;
  raw: string;
  key: FilterKey | null;
  value: string;
}

/** Split text into words. A quoted value with spaces stays one word. */
export function tokens(text: string): Token[] {
  const found: Token[] = [];
  let index = 0;
  while (index < text.length) {
    if (/\s/.test(text[index]!)) {
      index++;
      continue;
    }

    const start = index;
    let quoted = false;
    while (index < text.length && (quoted || !/\s/.test(text[index]!))) {
      if (text[index] === "\\" && quoted) {
        index++;
      } else if (text[index] === '"') {
        quoted = !quoted;
      }

      index++;
    }

    found.push(token(text.slice(start, index), start));
  }

  return found;
}

function token(raw: string, start: number): Token {
  const match = CHIP_KEY.exec(raw);
  if (!match) {
    return { start, end: start + raw.length, raw, key: null, value: raw };
  }

  let value = raw.slice(match[0].length);

  // An unclosed quote yields what's typed so far.
  if (value.startsWith('"')) {
    value = readValue(value, 0)?.value ?? value.slice(1).replace(/\\(.)/g, "$1");
  }

  return { start, end: start + raw.length, raw, key: match[1]!.toLowerCase() as FilterKey, value };
}

/** Find the word touching the caret, or an empty token between words. */
export function tokenAt(text: string, caret: number): Token {
  const touching = tokens(text).find(each => each.start <= caret && caret <= each.end);

  return touching ?? { start: caret, end: caret, raw: "", key: null, value: "" };
}

/** Remove a word and one adjacent space, returning the new text and caret. */
export function without(text: string, word: Pick<Token, "start" | "end">): { text: string; caret: number } {
  let { start, end } = word;
  if (text[end] === " ") {
    end++;
  } else if (start > 0 && text[start - 1] === " ") {
    start--;
  }

  return { text: text.slice(0, start) + text.slice(end), caret: start };
}

/** Return search text without the filter still being typed at the caret. */
export function searchedText(text: string, caret: number | null): string {
  if (caret === null) {
    return text;
  }

  const typing = tokenAt(text, caret);

  return typing.key ? without(text, typing).text : text;
}

interface TakenChips {
  chips: SearchChip[];
  text: string;
  caret: number | null;
}

/**
 * Turn the finished filter words of text into chips and remove them. The word
 * at the caret stays unless caret is null. The caret moves with the text.
 * known returns the archive's spelling of a value, or null when the archive
 * has none. A word with an unknown value stays text.
 */
export function takeChips(
  text: string,
  caret: number | null,
  known: (key: FilterKey, value: string) => string | null,
): TakenChips {
  const chips: SearchChip[] = [];
  let rest = text;
  let at = caret;

  // Work backwards so earlier offsets stay valid.
  for (const word of tokens(text).reverse()) {
    if (!word.key || (caret !== null && word.start <= caret && caret <= word.end)) {
      continue;
    }

    const value = known(word.key, word.value);
    const chip = value === null ? null : chipOf(word.key, value);
    if (!chip) {
      continue;
    }

    chips.unshift(chip);
    const cut = without(rest, word);
    const removed = rest.length - cut.text.length;
    rest = cut.text;
    if (at !== null && at > cut.caret) {
      at = Math.max(cut.caret, at - removed);
    }
  }

  return { chips, text: rest, caret: at };
}
