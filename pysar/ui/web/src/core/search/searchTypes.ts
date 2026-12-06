import type { SoundStateName } from "../../../shared/archives";

export type FilterKey = "is" | "type" | "player" | "bank" | "group" | "id";
export type KindValue = "seq" | "wave" | "stream";

/**
 * A filter chip with its canonical value, like is:loops, type:stream or
 * player:PL_BGM. State and kind chips hold the names that STATE_BITS and
 * KINDS use.
 */
export type SearchChip =
  | { key: "is"; value: SoundStateName }
  | { key: "type"; value: KindValue }
  | { key: "player" | "bank" | "group" | "id"; value: string };

/**
 * A tab's search. query is the text, like player:PL_BGM jump. It holds the
 * name and ID chips first and then the words. types holds the kind and state
 * chips as bits.
 */
export interface Search {
  query: string;
  types: number;
}

// Name and ID chips are stored in query text. Kind and state chips use bits.
export const QUERY_KEYS = new Set<FilterKey>(["player", "bank", "group", "id"]);

// Low three bits select the host's sequence, wave and stream kinds.
export const ALL_KINDS = 7;

/** Kind bits in types and their host names. */
export const KINDS: Record<KindValue, { bit: number; kind: "SEQ" | "WAVE" | "STRM" }> = {
  seq: { bit: 1, kind: "SEQ" },
  wave: { bit: 2, kind: "WAVE" },
  stream: { bit: 4, kind: "STRM" },
};
export const KIND_ORDER: readonly KindValue[] = ["seq", "wave", "stream"];

/** States in display order, with the most important first. */
export const STATE_ORDER: readonly SoundStateName[] = ["missing", "empty", "edited", "holds", "loops"];
export const STATE_BITS: Record<SoundStateName, number> = {
  loops: 8,
  holds: 16,
  edited: 32,
  missing: 64,
  empty: 128,
};

// The five state bits sit above the three kind bits in the same mask.
export const ALL_STATE_BITS = 248;

export const STATE_LABELS: Record<SoundStateName, string> = {
  missing: "Missing",
  empty: "Empty",
  edited: "Edited",
  holds: "Holds",
  loops: "Loops",
};

// The words a user may type after type: and is:, and the value that each word
// stands for.
export const KIND_WORDS: Record<string, KindValue> = {
  seq: "seq",
  seqs: "seq",
  sequence: "seq",
  sequences: "seq",
  sseq: "seq",
  wave: "wave",
  waves: "wave",
  wav: "wave",
  stream: "stream",
  streams: "stream",
  strm: "stream",
  stm: "stream",
};

export const STATE_WORDS: Record<string, SoundStateName> = {
  loops: "loops",
  loop: "loops",
  looping: "loops",
  holds: "holds",
  hold: "holds",
  held: "holds",
  edited: "edited",
  edit: "edited",
  changed: "edited",
  missing: "missing",
  empty: "empty",
  silent: "empty",
};
