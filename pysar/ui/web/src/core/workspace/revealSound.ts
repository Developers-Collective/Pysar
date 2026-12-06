import { createContext } from "react";
import type { ArchiveSummary, SoundRow } from "../../../shared/archives";
import { keysOf } from "../commands/commandTable";
import { ALL_KINDS, ALL_STATE_BITS, hasStateOf } from "../search/soundSearch";

/**
 * A request to reveal a sound in archive id. The nonce distinguishes repeated
 * requests for the same sound.
 */
export interface RevealRequest {
  id: string;
  sound: SoundRow;
  nonce: number;
}

/** The app's handler that reveals a sound, or null in a test harness. */
export const RevealSoundContext = createContext<((id: string, sound: SoundRow) => void) | null>(null);

// Kind bits match the host's sound query filter mask.
const TYPE_BITS: Record<string, number> = { SEQ: 1, WAVE: 2, STRM: 4 };

/** The active filters that prevent a sound from appearing. */
export interface HiddenBy {
  search: boolean;
  types: boolean;
}

/**
 * Return which of the search and the filter hide sound, or null for neither.
 *
 * The search matches the host's rules. It hides a sound when neither its name
 * nor its ID contains the words, ignoring case. It also hides a sound outside
 * the search's id: ranges. Pass search as plain words or as the result of
 * rowSearch().
 *
 * The filter hides a sound of another kind. It also hides a sound with none of
 * the filtered states.
 */
export function hiddenBy(
  sound: SoundRow,
  search: string | { text: string; ids: readonly (readonly [number, number])[] },
  types: number,
): HiddenBy | null {
  const { text: words, ids } = typeof search === "string" ? { text: search, ids: [] } : search;
  const text = words.trim().toLowerCase();
  const inRange = ids.some(([first, last]) => first <= sound.sound_id && sound.sound_id <= last);
  const outside = ids.length > 0 && !inRange;
  const matchesWords = sound.name.toLowerCase().includes(text) || String(sound.sound_id).includes(text);
  const searched = outside || (text !== "" && !matchesWords);

  const kinds = types & ALL_KINDS;
  const otherKind = kinds !== ALL_KINDS && (kinds & (TYPE_BITS[sound.sound_type] ?? 0)) === 0;
  const filtered = otherKind || !hasStateOf(sound, types);
  if (!searched && !filtered) {
    return null;
  }

  return { search: searched, types: filtered };
}

/**
 * Widen the filter bits in types so that they show sound.
 *
 * The sound's kind is added. If that covers every kind the archive has, the
 * filter becomes all kinds. The filters offer only those kinds anyway. If the
 * sound has none of the filtered states, the state filters are dropped.
 */
export function typesWith(types: number, sound: SoundRow, summary: ArchiveSummary): number {
  const kinds = types & ALL_KINDS;
  const next = kinds | (TYPE_BITS[sound.sound_type] ?? ALL_KINDS);
  const offered = (summary.seq_count ? 1 : 0) | (summary.wave_count ? 2 : 0) | (summary.stream_count ? 4 : 0);
  const shown = (next & offered) === offered ? ALL_KINDS : next;

  return hasStateOf(sound, types) ? shown | (types & ALL_STATE_BITS) : shown;
}

/** Return the Reveal selected sound shortcut for use in hints. */
export const revealShortcut = (): string => keysOf("view.reveal");
