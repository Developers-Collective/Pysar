// Derive search tokens independently of the field and its host requests.
// Suggestions match the part of a token before the caret.

import type { ArchiveSummary, SoundFilters, SoundStateSummary } from "../../../shared/archives";
import {
  knownValue,
  type SuggestContext,
  type Suggestion,
  type Suggestions,
} from "../../core/search/searchSuggestions";
import {
  type Search,
  type SearchChip,
  searchedText,
  type Token,
  takeChips,
  tokenAt,
  withChip,
  withWords,
} from "../../core/search/soundSearch";

/**
 * Return the caret's token with its value truncated at the caret. For example,
 * "player:music" at caret 9 has value "mu".
 */
export function typedAt(text: string, caret: number): Token {
  const word = tokenAt(text, caret);
  if (!word.key) {
    const raw = word.raw.slice(0, Math.max(0, caret - word.start));
    return { ...word, raw, value: raw };
  }

  // The value starts after the key's colon and its opening quote, if any.
  const quote = word.raw[word.key.length + 1] === '"' ? 1 : 0;
  const head = word.start + word.key.length + 1 + quote;
  return { ...word, value: word.value.slice(0, Math.max(0, caret - head)) };
}

/** Remaining draft text and the complete search that the archive should run. */
export interface DraftSearch {
  text: string;
  caret: number | null;
  search: Search;
}

/**
 * Convert complete filters to chips and return the remaining editable text.
 * Pass null for at when editing ends to convert the caret's filter too.
 */
export function searchFromDraft(
  text: string,
  at: number | null,
  filters: SoundFilters | undefined,
  extra: readonly SearchChip[],
  base: Search,
): DraftSearch {
  const taken = takeChips(text, at, (key, value) => knownValue(key, value, { filters }));
  let search = withWords(base, searchedText(taken.text, taken.caret));
  for (const chip of [...taken.chips, ...extra]) {
    search = withChip(search, chip, true);
  }

  return { text: taken.text, caret: taken.caret, search };
}

/** Build suggestion counts from the currently available archive metadata. */
export function suggestionContext(
  search: Search,
  summary: ArchiveSummary | undefined,
  states: SoundStateSummary | undefined,
  filters: SoundFilters | undefined,
): SuggestContext {
  return {
    search,
    sounds: summary?.sound_count ?? 0,
    kinds: {
      seq: summary?.seq_count ?? 0,
      wave: summary?.wave_count ?? 0,
      stream: summary?.stream_count ?? 0,
    },
    states,
    filters,
    counts: {
      player: summary?.player_count ?? 0,
      bank: summary?.bank_count ?? 0,
      group: summary?.group_count ?? 0,
    },
  };
}

/** Return the indexes of all suggestion rows except notes. */
export function choosableRows(items: readonly Suggestion[]): number[] {
  const rows: number[] = [];
  for (const [index, item] of items.entries()) {
    if (item.type !== "note") {
      rows.push(index);
    }
  }

  return rows;
}

/**
 * Return the index of the suggestion row to highlight, or -1 for none.
 *
 * The active row stays highlighted while it can be picked. Otherwise the row
 * of the chip being edited is highlighted. The first row that can be picked
 * is used only when suggestions.pick is true.
 */
export function suggestedIndex(suggestions: Suggestions | null, active: number, editing: SearchChip | null): number {
  const items = suggestions?.items ?? [];
  const choosable = choosableRows(items);
  if (choosable.includes(active)) {
    return active;
  }

  if (editing) {
    const edited = items.findIndex(
      item => item.type === "value" && item.chip.key === editing.key && item.chip.value === editing.value,
    );
    if (edited >= 0) {
      return edited;
    }
  }

  if (suggestions?.pick) {
    return choosable[0] ?? -1;
  }

  return -1;
}
