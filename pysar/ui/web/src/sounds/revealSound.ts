import { createContext } from "react";
import { shortcut } from "../common";
import type { ArchiveSummary, SoundRow } from "../../shared/archives";
import { ALL_STATE_BITS, hasStateOf } from "./soundSearch";

// Reveal a sound in its archive's list. Triggered from the player bar's title, an inspector's
// title or View > Reveal Selected Sound. App brings the tab forward with its list showing. SoundList then
// selects the sound, scrolls to it and highlights it.

/** A reveal for the list of archive id. The nonce lets the same sound be requested again. */
export interface RevealRequest { id: string; sound: SoundRow; nonce: number }

/** App's reveal handler. null in a harness. */
export const RevealSoundContext = createContext<((id: string, sound: SoundRow) => void) | null>(null);

/** Kind filter bits as SoundTypeFilters and desktop.getSoundPage use them */
const TYPE_BITS: Record<string, number> = { SEQ: 1, WAVE: 2, STRM: 4 };
const ALL_TYPES = 7;

export interface HiddenBy { search: boolean; types: boolean }

/** Whether the search or the filter hides a sound, or null if neither does.

    Matches the host's search (archives/sound_search.py): the words in the name or number in any
    case, plus the search's id-range chips. search is plain words or rowSearch()'s result. The
    filter hides a sound of another kind or one with none of the filtered states. */
export function hiddenBy(sound: SoundRow, search: string | { text: string; ids: readonly (readonly [number, number])[] }, types: number): HiddenBy | null {
  const { text: words, ids } = typeof search === "string" ? { text: search, ids: [] } : search;
  const text = words.trim().toLowerCase();
  const outside = ids.length > 0 && !ids.some(([first, last]) => first <= sound.sound_id && sound.sound_id <= last);
  const searched = outside || (Boolean(text) && !sound.name.toLowerCase().includes(text) && !String(sound.sound_id).includes(text));
  const kinds = types & ALL_TYPES;
  const filtered = (kinds !== ALL_TYPES && !(kinds & (TYPE_BITS[sound.sound_type] ?? 0))) || !hasStateOf(sound, types);
  return searched || filtered ? { search: searched, types: filtered } : null;
}

/** types widened to show the sound. Adds its kind, and becomes All once that covers every kind
    the archive has (the filters offer only those). State filters it fails are dropped. */
export function typesWith(types: number, sound: SoundRow, summary: ArchiveSummary): number {
  const kinds = types & ALL_TYPES;
  const next = kinds | (TYPE_BITS[sound.sound_type] ?? ALL_TYPES);
  const offered = (summary.seq_count ? 1 : 0) | (summary.wave_count ? 2 : 0) | (summary.stream_count ? 4 : 0);
  const shown = (next & offered) === offered ? ALL_TYPES : next;
  return hasStateOf(sound, types) ? shown | (types & ALL_STATE_BITS) : shown;
}

/** The Reveal Selected Sound shortcut, for hints */
export const revealShortcut = () => shortcut("J");
