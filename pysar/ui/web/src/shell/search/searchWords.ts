// Labels and details of search chips and their suggestions, shared by the
// field and the suggestion popover.

import type { SoundStateName } from "../../../shared/archives";
import type { SuggestContext, Suggestion } from "../../core/search/searchSuggestions";
import {
  type FilterKey,
  KIND_ORDER,
  type KindValue,
  type SearchChip,
  STATE_LABELS,
} from "../../core/search/soundSearch";
import { count as formatCount, plural } from "../../core/wording/words";
import { idNote, NO_FILTERS, noValues } from "../../ui/shellWords";

export const KEY_LABELS: Record<FilterKey, string> = {
  is: "State",
  type: "Type",
  player: "Player",
  bank: "Bank",
  group: "Group",
  id: "Sound ID",
};

export const KEY_TITLES: Record<FilterKey, string> = {
  is: "States",
  type: "Types",
  player: "Players",
  bank: "Banks",
  group: "Groups",
  id: "Sound IDs",
};

export const KIND_LABELS: Record<KindValue, string> = { seq: "Sequences", wave: "Waves", stream: "Streams" };
export const KIND_CODES: Record<KindValue, string> = { seq: "SEQ", wave: "WAVE", stream: "STRM" };

/** Filter keys whose values are names of the archive's items. */
export type Named = "player" | "bank" | "group";

const NOUNS: Record<Named, [string, string]> = {
  player: ["player", "players"],
  bank: ["bank", "banks"],
  group: ["group", "groups"],
};

const isNamed = (key: FilterKey | null): key is Named => key === "player" || key === "bank" || key === "group";

const DETAIL_STATES: readonly SoundStateName[] = ["loops", "holds", "edited", "missing", "empty"];

type Note = Extract<Suggestion, { type: "note" }>["note"];

/**
 * Return a chip's display value. Closed ID ranges use an en dash between
 * endpoints. Open ranges use a trailing plus, like "100+".
 */
export function chipLabel(chip: SearchChip): string {
  if (chip.key === "id") {
    return chip.value.endsWith("-") ? `${chip.value.slice(0, -1)}+` : chip.value.replace("-", "–");
  }

  return chip.value;
}

/** Return a suggested value's label, like "Loops" or "Streams". */
export function valueLabel(chip: SearchChip): string {
  if (chip.key === "is") {
    return STATE_LABELS[chip.value];
  }

  if (chip.key === "type") {
    return KIND_LABELS[chip.value];
  }

  return chipLabel(chip);
}

/** Return the code that colors a type chip by its kind, like "STRM". */
export function kindCode(chip: SearchChip): string | undefined {
  return chip.key === "type" ? KIND_CODES[chip.value] : undefined;
}

/**
 * Return a note row's text among the suggestions, such as a loading status.
 *
 * typedKey is the filter key typed at the caret. When a player, bank or group
 * filter has no matching values, the note names that kind of item.
 */
export function noteText(note: Note, typedKey: FilterKey | null, soundCount: number): string {
  if (note === "loading") {
    return "Loading…";
  }

  if (note === "id") {
    return idNote(soundCount);
  }

  if (isNamed(typedKey)) {
    return noValues(NOUNS[typedKey][1]);
  }

  return NO_FILTERS;
}

/**
 * Return the detail shown beside a filter key among the suggestions, like
 * "loops 3, edited 12" or "2 banks".
 */
export function keyDetail(key: FilterKey, context: SuggestContext): string {
  if (key === "is") {
    const counts = context.states?.counts;
    if (!counts) {
      return DETAIL_STATES.join(", ");
    }

    const found = DETAIL_STATES.filter(state => counts[state] > 0);
    if (!found.length) {
      return "none known yet";
    }

    return found.map(state => `${state} ${formatCount(counts[state])}`).join(", ");
  }

  if (key === "type") {
    const present = KIND_ORDER.filter(kind => context.kinds[kind] > 0);
    return present.map(kind => `${kind} ${formatCount(context.kinds[kind])}`).join(", ");
  }

  if (key === "id") {
    return context.sounds ? `0–${formatCount(context.sounds - 1)}` : "";
  }

  const count = context.filters?.[`${key}s`].length ?? context.counts[key];
  const [one, many] = NOUNS[key];
  return plural(count, one, many);
}
