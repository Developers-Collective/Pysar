// Scope, sort and step through the host's wave list. Format wave facts and
// build sound list searches for the sounds that play a wave.

import type { WaveArchiveSummary, WaveList, WaveRegionUse, WaveRow } from "../../../shared/waves";
import { writeChip } from "../../core/search/soundSearch";
import { count, plural } from "../../core/wording/words";
import { archiveCache } from "../../core/workspace/archiveCaches";
import { formatPlaybackTime } from "../player/playerTime";
import { FIXED_WAVES, hertz, READ_ONLY_TITLE, UNUSED_WAVE, waveSoundData, waveVelocityRange } from "./wavesWords";

/**
 * Which waves the list shows: all of them, the unused or unreadable ones, or
 * the waves of one wave archive by its index.
 */
export type WaveScope = "all" | "unused" | "unreadable" | number;

/** The list's columns that a click on their heading sorts by. */
export type WaveSortKey = "index" | "name" | "rate" | "length" | "size" | "used";

/** The column the wave list is sorted by, and which way. */
export interface WaveSort {
  key: WaveSortKey;
  direction: "asc" | "desc";
}

/** The host's order: by wave archive, then by index in it. */
export const DEFAULT_WAVE_SORT: WaveSort = { key: "index", direction: "asc" };

/**
 * The Waves view's state kept per archive while switching between tabs or
 * views: the scope, sort, selected wave key and the list's scroll offset.
 */
export interface Kept {
  scope: WaveScope;
  sort: WaveSort;
  selected: string | null;
  scrollTop: number;
}

export const kept = archiveCache<Kept>();

/**
 * A wave's key, like "2/1": its wave archive's index, then its own index.
 * The key stays the same as the list changes.
 */
export const waveKey = (wave: { archive: number; index: number }) => `${wave.archive}/${wave.index}`;

/** Whether no instrument and no wave sound plays the wave. */
export const isUnused = (wave: Pick<WaveRow, "instruments" | "sounds">): boolean => !wave.instruments && !wave.sounds;

/**
 * The waves in scope, in the list's order. A wave is unreadable when it can't
 * be read itself or its whole wave archive can't.
 */
export function scopeWaves(list: WaveList, scope: WaveScope): WaveRow[] {
  if (scope === "all") {
    return list.waves;
  }

  if (scope === "unused") {
    return list.waves.filter(isUnused);
  }

  if (scope === "unreadable") {
    return list.waves.filter(wave => Boolean(wave.error) || Boolean(list.archives[wave.archive]?.error));
  }

  return list.waves.filter(wave => wave.archive === scope);
}

/**
 * The scope while the wave archives still list it, else "all". Unused and
 * Unreadable leave the list with their last wave, like after an edit. A
 * wave archive stays as long as the archive has it.
 */
export function listedScope(list: WaveList, scope: WaveScope): WaveScope {
  if (typeof scope === "number") {
    return list.archives.some(archive => archive.index === scope) ? scope : "all";
  }

  return scope === "all" || scopeWaves(list, scope).length ? scope : "all";
}

// Columns of amounts first sort from the most to the least, like a file
// browser's size column. The others first sort from A to Z.
const MOST_FIRST: ReadonlySet<WaveSortKey> = new Set(["rate", "length", "size", "used"]);

/**
 * The sort after a click on a column's heading. The sorted column turns
 * around. Another column sorts from the start: A to Z for text and the
 * order of the wave archives for the index, the most first for amounts.
 */
export function nextWaveSort(current: WaveSort, key: WaveSortKey): WaveSort {
  if (current.key === key) {
    return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  }

  return { key, direction: MOST_FIRST.has(key) ? "desc" : "asc" };
}

// The value that each column sorts a wave by. null for a wave without one,
// like an unnamed or unreadable wave.
const SORT_VALUES: Record<Exclude<WaveSortKey, "index">, (wave: WaveRow) => string | number | null> = {
  name: wave => wave.name,
  rate: wave => (wave.sampleRate > 0 ? wave.sampleRate : null),
  length: wave => (wave.sampleRate > 0 ? wave.samples / wave.sampleRate : null),
  size: wave => wave.size,
  used: wave => wave.instruments + wave.sounds,
};

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * The waves in a new array, sorted by one column. Waves without a value in
 * that column come last either way. Waves with equal values stay in the
 * host's order: by wave archive, then by index.
 */
export function sortWaves(rows: readonly WaveRow[], sort: WaveSort): WaveRow[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const byPlace = (a: WaveRow, b: WaveRow) => a.archive - b.archive || a.index - b.index;
  if (sort.key === "index") {
    return [...rows].sort((a, b) => sign * byPlace(a, b));
  }

  const value = SORT_VALUES[sort.key];
  return [...rows].sort((a, b) => compareValues(value(a), value(b), sign) || byPlace(a, b));
}

function compareValues(a: string | number | null, b: string | number | null, sign: number): number {
  if (a === b) {
    return 0;
  }

  if (a === null || b === null) {
    return a === null ? 1 : -1;
  }

  const order = typeof a === "string" && typeof b === "string" ? names.compare(a, b) : Number(a) - Number(b);
  return sign * order;
}

/**
 * The wave before or after the selected one in rows, for Previous and Next.
 * Next gives the first wave when no wave in rows is selected. Past either
 * end, and for Previous without a selected wave, it's null.
 */
export function steppedWave(rows: readonly WaveRow[], selected: string | null, delta: -1 | 1): WaveRow | null {
  const at = selected === null ? -1 : rows.findIndex(row => waveKey(row) === selected);
  if (at === -1) {
    return delta === 1 ? (rows[0] ?? null) : null;
  }

  return rows[at + delta] ?? null;
}

/** Format seconds as a duration or position, like "0:01.25". */
export const formatSeconds = (seconds: number) => formatPlaybackTime(seconds);

/**
 * The length of one pass through the wave, like 0:01.50. Return an en dash
 * when the sample rate is unknown.
 */
export function formatLength(wave: Pick<WaveRow, "samples" | "sampleRate">): string {
  return wave.sampleRate > 0 ? formatSeconds(wave.samples / wave.sampleRate) : "–";
}

/** Format loop times joined by an en dash, or an en dash when absent. */
export function formatLoop(wave: Pick<WaveRow, "loop" | "sampleRate">): string {
  if (!wave.loop || wave.sampleRate <= 0) {
    return "–";
  }

  return `${formatSeconds(wave.loop[0] / wave.sampleRate)}–${formatSeconds(wave.loop[1] / wave.sampleRate)}`;
}

/** A sample rate in kHz, like 32 kHz or 22.05 kHz. An en dash for 0. */
export function formatRate(hertz: number): string {
  if (hertz <= 0) {
    return "–";
  }

  const kilo = Math.round(hertz / 10) / 100;
  return `${kilo.toLocaleString("en-US", { maximumFractionDigits: 2 })} kHz`;
}

export function formatChannels(channels: number): string {
  return channels === 1 ? "Mono" : channels === 2 ? "Stereo" : channels > 0 ? `${channels} channels` : "–";
}

/** A readable wave's channels and sample rate, like "Mono, 32,000 Hz". */
export function formatAudio(wave: Pick<WaveRow, "channels" | "sampleRate">): string {
  return `${formatChannels(wave.channels)}, ${hertz(wave.sampleRate)}`;
}

/** Format a byte count as a readable size, like "4.7 KB". */
export function formatSize(size: number): string {
  if (size < 1024) {
    return `${size} B`;
  }

  const units = ["KB", "MB", "GB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/**
 * The Used by cell's text and tooltip: how many instruments (bank programs)
 * and wave sounds play the wave. The text reads like "3 instr., 1 sound"
 * and the tooltip like "Played by 3 instruments and 1 sound". A wave that
 * nothing plays reads "Unused".
 */
export function usedBy(wave: Pick<WaveRow, "instruments" | "sounds">): {
  text: string;
  title: string;
  unused: boolean;
} {
  const { instruments, sounds } = wave;
  if (!instruments && !sounds) {
    return {
      text: "Unused",
      title: UNUSED_WAVE,
      unused: true,
    };
  }
  const parts = [instruments && plural(instruments, "instrument"), sounds && plural(sounds, "sound")].filter(
    Boolean,
  ) as string[];
  const text = instruments && sounds ? `${count(instruments)} instr., ${plural(sounds, "sound")}` : (parts[0] ?? "");
  return { text, title: `Played by ${parts.join(" and ")}`, unused: false };
}

/**
 * Why a wave can't be deleted, like "Played by 3 instruments and 1 sound.".
 * null if it can: nothing plays it and Pysar can change the archive.
 */
export function deleteProblem(
  wave: Pick<WaveRow, "instruments" | "sounds">,
  list: Pick<WaveList, "canDelete">,
  readOnly: boolean,
): string | null {
  if (readOnly) {
    return READ_ONLY_TITLE;
  }

  if (!list.canDelete) {
    return FIXED_WAVES;
  }

  return isUnused(wave) ? null : `${usedBy(wave).title}.`;
}

/**
 * A wave archive's name for lists and captions, like "WA_VO_MARIO". A wave
 * archive without a name goes by the first bank or wave sound that plays
 * from it. With neither it goes by its label, like "Wave archive 12".
 */
export const archiveShortLabel = (archive: WaveArchiveSummary): string =>
  archive.name ?? archive.owners[0] ?? archive.label;

/**
 * The tooltip of a wave archive, like "Wave archive 1: WAVE_VOICE". A wave
 * archive without a name says what plays from it instead, like "Wave
 * archive 0, of the bank BANK_SE".
 */
export function archiveTitle(archive: WaveArchiveSummary): string {
  const place = `Wave archive ${archive.index}`;
  if (archive.name) {
    return `${place}: ${archive.name}`;
  }

  if (!archive.ownerCount) {
    return place;
  }

  const more =
    archive.ownerCount > archive.owners.length ? ` and ${archive.ownerCount - archive.owners.length} more` : "";
  const what = archive.owner === "bank" ? "the bank" : waveSoundData;
  return `${place}, of ${what} ${archive.owners.join(", ")}${more}`;
}

const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** Format a MIDI key as a note name with C4 at 60. */
export const keyName = (key: number) => `${NOTES[((key % 12) + 12) % 12]!}${Math.floor(key / 12) - 1}`;

/**
 * Describe a region's key and velocity ranges. Join range endpoints with an
 * en dash, or use "All keys" when the region spans the whole keyboard.
 */
export function regionLabel(region: WaveRegionUse): string {
  const [low, high] = region.keys;
  const keys = low <= 0 && high >= 127 ? "All keys" : low === high ? keyName(low) : `${keyName(low)}–${keyName(high)}`;
  const [soft, loud] = region.velocities;
  return soft <= 0 && loud >= 127 ? keys : waveVelocityRange(keys, soft, loud);
}

/**
 * The values of the fewest id: chips that cover these ids. [12, 3, 10, 11]
 * gives ["3", "10-12"].
 */
export function idRuns(ids: readonly number[]): string[] {
  const sorted = [...new Set(ids)].filter(id => Number.isInteger(id) && id >= 0).sort((a, b) => a - b);
  const runs: string[] = [];
  for (let at = 0; at < sorted.length; ) {
    let end = at;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) {
      end++;
    }
    runs.push(sorted[at] === sorted[end] ? `${sorted[at]}` : `${sorted[at]}-${sorted[end]}`);
    at = end + 1;
  }
  return runs;
}

// Most values one search key takes. Matches VALUE_LIMIT in
// sounds/sound_search.py.
const CHIP_LIMIT = 64;

/** Build a sound list search for the given IDs, like "id:7 id:40-41". */
export function soundsQuery(ids: readonly number[]): string {
  return idRuns(ids)
    .slice(0, CHIP_LIMIT)
    .map(value => writeChip({ key: "id", value }))
    .join(" ");
}

/**
 * A sound-list search for the sequences that play these banks, like
 * 'bank:BANK_SE bank:"BANK BGM"'. Unnamed banks can't be searched for.
 */
export function banksQuery(names: readonly (string | null)[]): string {
  const named = [...new Set(names.filter((name): name is string => Boolean(name)))];
  return named
    .slice(0, CHIP_LIMIT)
    .map(value => writeChip({ key: "bank", value }))
    .join(" ");
}
