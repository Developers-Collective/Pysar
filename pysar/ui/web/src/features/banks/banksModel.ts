// Derive bank lists, program ranges and region selections from host data.
// The helpers keep filtering and instrument geometry independent of React.
//
// Keys are 0-127 with C4 at 60, like the sequence keyboard. DS banks store each
// program's kind. Other platforms only store "key regions". The view tells a
// drum set (one instrument per key) from a key split by the regions' shape.

import type {
  BankDetails,
  BankProgram,
  BankRegion,
  BankRow,
  BankStores,
  BankWave,
  BankWaveArchive,
} from "../../../shared/banks";
import { writeChip } from "../../core/search/soundSearch";
import { KEY_REGION_EXPLANATION, NO_WAVE_ARCHIVE, ownWaveFiles } from "./banksWords";

export const KEYS = 128;
export const MAX_VELOCITY = 127;

/** Initial audition velocity, matching the sequence keyboard. */
export const DEFAULT_VELOCITY = 96;

/** Initial sound row count. Show more adds four times this count. */
export const SOUND_ROWS = 50;

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** Format a MIDI key as a note name, like "C4" for 60. */
export const noteName = (key: number) => `${NOTE_NAMES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
export const isBlackKey = (key: number) => [1, 3, 6, 8, 10].includes(((key % 12) + 12) % 12);

/** Join key names with an en dash, or show one name when low equals high. */
export function keySpan([low, high]: readonly [number, number]): string {
  return low === high ? noteName(low) : `${noteName(low)}–${noteName(high)}`;
}

/**
 * Format a velocity range with an en dash, or one value for equal limits.
 * Return null when the range covers every velocity from 0 to 127.
 */
export function velocitySpan([low, high]: readonly [number, number]): string | null {
  if (low <= 0 && high >= MAX_VELOCITY) {
    return null;
  }

  return low === high ? `${low}` : `${low}–${high}`;
}

export type BankSortKey = "id" | "name" | "programs" | "waveArchives" | "sounds";

/** Active sort column and direction of the bank list. */
export interface BankSort {
  key: BankSortKey;
  descending: boolean;
}
export const DEFAULT_SORT: BankSort = { key: "id", descending: false };

/**
 * The sort after a click on the heading of column key. The sorted column
 * flips its direction. Another column sorts ascending, except that counts
 * start with the most.
 */
export function nextSort(sort: BankSort, key: BankSortKey): BankSort {
  if (sort.key === key) {
    return { key, descending: !sort.descending };
  }

  return { key, descending: key === "programs" || key === "sounds" };
}

/** Find banks matching every query word across names, IDs and wave archives. */
export function filterBanks(rows: readonly BankRow[], query: string): BankRow[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [...rows];
  }

  return rows.filter(row => {
    const text = [row.name, String(row.index), ...row.waveArchives.map(each => each.name)].join("\n").toLowerCase();
    return words.every(word => text.includes(word));
  });
}

/**
 * Sort the banks, with ties broken by ID. Sorting by programs puts banks with
 * unreadable programs last.
 */
export function sortBanks(rows: readonly BankRow[], sort: BankSort): BankRow[] {
  const sign = sort.descending ? -1 : 1;
  const byKey = (a: BankRow, b: BankRow): number => {
    switch (sort.key) {
      case "id":
        return a.index - b.index;
      case "name":
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      case "programs":
        return (a.programs ?? 0) - (b.programs ?? 0);
      case "waveArchives":
        return waveArchivesText(a.waveArchives).localeCompare(waveArchivesText(b.waveArchives), undefined, {
          numeric: true,
        });
      case "sounds":
        return a.sounds - b.sounds;
    }
  };
  return [...rows].sort((a, b) => {
    if (sort.key === "programs" && (a.programs === null) !== (b.programs === null)) {
      return a.programs === null ? 1 : -1;
    }

    return sign * byKey(a, b) || a.index - b.index;
  });
}

/**
 * The bank's wave archive names for the list, joined with commas. "Its own"
 * when the bank's file carries its waves (Wii).
 */
export function waveArchivesText(waveArchives: readonly BankWaveArchive[]): string {
  if (!waveArchives.length) {
    return "";
  }

  if (waveArchives.every(each => each.own)) {
    return "Its own";
  }

  return waveArchives.map(each => each.name).join(", ");
}

/**
 * The names of the wave archives that a bank plays from, joined with commas,
 * for the bank's header. "" for a bank that carries its own waves, like on
 * the Wii, and for a bank without any.
 */
export function sharedWaveArchives(waveArchives: readonly BankWaveArchive[]): string {
  return waveArchives.every(each => each.own) ? "" : waveArchives.map(each => each.name).join(", ");
}

/** Describe a bank's wave archives in a tooltip. */
export function waveArchivesTitle(waveArchives: readonly BankWaveArchive[]): string {
  if (!waveArchives.length) {
    return NO_WAVE_ARCHIVE;
  }

  if (waveArchives.every(each => each.own)) {
    const named = waveArchives
      .map(each => (each.index === null ? each.name.toLowerCase() : `wave archive ${each.index}`))
      .join(", ");
    return ownWaveFiles(named);
  }
  return `Plays waves of ${waveArchives.map(each => each.name).join(", ")}`;
}

/** Build a bank: search chip for sounds that play the named bank. */
export const bankSoundsQuery = (name: string) => writeChip({ key: "bank", value: name });

/** Count visible sounds after more presses of Show more. */
export const soundsShown = (total: number, more: number) => Math.min(total, SOUND_ROWS * (1 + 4 * more));

/**
 * A program's kind as the view labels it, like "Drum set". hint explains a
 * label inferred from the regions. velocities is true when the program also
 * splits by velocity.
 */
export interface ProgramKindLabel {
  label: string;
  hint: string | null;
  velocities: boolean;
}

/** One key range and its velocity regions. */
export interface KeyRegion {
  keys: [number, number];
  regions: BankRegion[];
}

/** Group consecutive regions with identical key bounds into key ranges. */
export function keyRegions(program: BankProgram): KeyRegion[] {
  const regions: KeyRegion[] = [];
  for (const region of program.regions) {
    const last = regions.at(-1);
    if (last && last.keys[0] === region.keys[0] && last.keys[1] === region.keys[1]) {
      last.regions.push(region);
    } else {
      regions.push({ keys: [region.keys[0], region.keys[1]], regions: [region] });
    }
  }
  return regions;
}

const covers = (span: readonly [number, number], first: number, last: number) => span[0] <= first && span[1] >= last;

/** Check whether any region covers only part of the velocity range. */
export function splitsVelocities(program: BankProgram): boolean {
  return program.regions.some(region => !covers(region.velocities, 0, MAX_VELOCITY));
}

const KIND_LABELS: Record<string, string> = {
  single: "Single",
  psg: "PSG square",
  noise: "PSG noise",
  "direct pcm": "Direct PCM",
  null: "Null",
  "drum set": "Drum set",
  "key split": "Key split",
  "velocity split": "Velocity split",
};
const TOLD_BY_SHAPE = KEY_REGION_EXPLANATION;

/**
 * The program's kind as stored in the bank. A bank that stores only "key
 * regions" says nothing more. Such a program counts as a drum set when every
 * key range is a single key, and as a key split otherwise.
 */
export function programKind(program: BankProgram): ProgramKindLabel {
  const velocities = splitsVelocities(program) && program.kind !== "velocity split";
  const keys = keyRegions(program);
  const byShape = () =>
    keys.length > 1 && keys.every(region => region.keys[0] === region.keys[1]) ? "Drum set" : "Key split";
  if (program.kind === "key regions") {
    return { label: byShape(), hint: TOLD_BY_SHAPE, velocities };
  }

  if (program.kind !== null) {
    return { label: KIND_LABELS[program.kind] ?? program.kind, hint: null, velocities };
  }

  // pysar_core gives no kind for this program, so work the kind out.
  const single = keys.length === 1 && covers(keys[0]!.keys, 0, KEYS - 1);
  return { label: single ? "Single" : byShape(), hint: null, velocities };
}

/** Return the lowest and highest playable keys, or null without regions. */
export function programKeys(program: BankProgram): [number, number] | null {
  if (!program.regions.length) {
    return null;
  }

  return [
    Math.min(...program.regions.map(region => region.keys[0])),
    Math.max(...program.regions.map(region => region.keys[1])),
  ];
}

/**
 * The region that plays key at velocity, or null. Mirrors the game's lookup:
 * the first key region with the key, then its first velocity region with the
 * velocity.
 */
export function regionAt(program: BankProgram | null, key: number, velocity: number): BankRegion | null {
  const keys = program ? keyRegions(program).find(region => key >= region.keys[0] && key <= region.keys[1]) : undefined;
  return keys?.regions.find(region => velocity >= region.velocities[0] && velocity <= region.velocities[1]) ?? null;
}

/**
 * For each of the 128 keys, the index of the key region that plays it (-1 for
 * none). The keyboard uses it to mark where regions start and end.
 */
export function keyRegionMap(program: BankProgram | null): number[] {
  const map = Array.from({ length: KEYS }, () => -1);
  if (!program) {
    return map;
  }

  keyRegions(program).forEach((region, place) => {
    for (let key = Math.max(0, region.keys[0]); key <= Math.min(KEYS - 1, region.keys[1]); key++) {
      if (map[key] === -1) {
        map[key] = place;
      }
    }
  });
  return map;
}

/** Clamp the root key to the region's key range for auditioning. */
export const auditionKey = (region: BankRegion) => Math.max(region.keys[0], Math.min(region.keys[1], region.rootKey));

/**
 * The velocity that a region's play button plays: preferred, clamped to the
 * region's range and at least 1.
 */
export const auditionVelocity = (region: BankRegion, preferred = DEFAULT_VELOCITY) =>
  Math.max(1, Math.max(region.velocities[0], Math.min(region.velocities[1], preferred)));

/**
 * Which instrument fields a platform's banks store. DS banks have no hold,
 * tune, volume, alternate assign or velocity splits.
 */
export function platformStores(platform: string) {
  const ds = platform === "DS";
  return { hold: !ds, tune: !ds, volume: !ds, alternateAssign: !ds, velocities: !ds };
}

/**
 * Whether a region keeps its release. A region that plays to the end loses
 * it where stores.releaseToEnd is false.
 *
 * ignores is the form's "Plays to the end" setting. "mixed" means that each
 * picked region keeps its own.
 */
export function keepsRelease(stores: BankStores, region: BankRegion, ignores: boolean | "mixed"): boolean {
  return stores.releaseToEnd !== false || !(ignores === "mixed" ? region.ignoresNoteOff : ignores);
}

/** Classify whether all, some or none of the regions keep their release. */
export function releaseKept(
  stores: BankStores,
  regions: readonly BankRegion[],
  ignores: boolean | "mixed",
): "all" | "some" | "none" {
  const kept = regions.filter(region => keepsRelease(stores, region, ignores)).length;
  return kept === regions.length ? "all" : kept ? "some" : "none";
}

/** Index bank waves by number. Null details produce an empty map. */
export function wavesByNumber(details: BankDetails | null): Map<number, BankWave> {
  return new Map((details?.waves ?? []).map(wave => [wave.number, wave]));
}

/** Split a pitch ratio into semitones and cents, like 1.5 into 7 and 2. */
export function tuneParts(tune: number): { semitones: number; cents: number } {
  const total = tune > 0 ? 1200 * Math.log2(tune) : 0;
  const semitones = Math.round(total / 100);
  return { semitones, cents: Math.round((total - semitones * 100) * 10) / 10 };
}

/** Convert semitones and cents to a pitch ratio. */
export const tuneOf = (semitones: number, cents: number) => 2 ** ((semitones * 100 + cents) / 1200);

/** Collect keys covered by the regions at the given indices. */
export function regionKeys(program: BankProgram | null, indexes: Iterable<number>): Set<number> {
  const keys = new Set<number>();
  for (const index of indexes) {
    const region = program?.regions[index];
    if (region) {
      for (let key = region.keys[0]; key <= region.keys[1]; key++) {
        keys.add(key);
      }
    }
  }
  return keys;
}

/** Return the shared value, or undefined for differing or empty values. */
export function shared<T>(values: readonly T[]): T | undefined {
  const first = values[0];
  return values.length && values.every(value => value === first) ? first : undefined;
}

/**
 * Update selected region indices after clicking index.
 *
 * Plain clicks select index alone, toggle (Cmd/Ctrl) flips index, and range
 * (Shift) selects the span from the last selected index to index.
 */
export function pickRegions(
  picked: readonly number[],
  index: number,
  { toggle = false, range = false } = {},
): number[] {
  if (range && picked.length) {
    const from = picked.at(-1)!;
    const [low, high] = from <= index ? [from, index] : [index, from];
    const span = Array.from({ length: high - low + 1 }, (_, step) => low + step);
    return [...picked.filter(each => !span.includes(each)), ...span];
  }
  if (toggle) {
    return picked.includes(index) ? picked.filter(each => each !== index) : [...picked, index];
  }

  return [index];
}

/** Index of the region that plays key at velocity, or -1. Mirrors regionAt. */
export function regionIndexAt(program: BankProgram | null, key: number, velocity: number): number {
  const region = regionAt(program, key, velocity);
  return region && program ? program.regions.indexOf(region) : -1;
}

/**
 * Where audio files dropped on a program go. "regions" puts the audio in the
 * region that was hit, or in all picked regions when the hit one is picked.
 * "kit" adds one key per file on keys that nothing plays, from key upward.
 */
export type WaveDrop = { kind: "regions"; regions: number[] } | { kind: "kit"; key: number };

/**
 * The drop for a hit on a region, or on a key at a velocity. null where the key
 * plays something, just not at that velocity.
 */
export function waveDrop(
  program: BankProgram,
  hit: { region: number } | { key: number; velocity: number },
  picked: readonly number[],
): WaveDrop | null {
  const index = "region" in hit ? hit.region : regionIndexAt(program, hit.key, hit.velocity);
  if (index >= 0 && program.regions[index]) {
    return { kind: "regions", regions: picked.includes(index) ? [...picked].sort((a, b) => a - b) : [index] };
  }
  if ("region" in hit || program.regions.some(region => hit.key >= region.keys[0] && hit.key <= region.keys[1])) {
    return null;
  }

  return { kind: "kit", key: hit.key };
}

/** The tabs of the Banks view's Details panel. */
export type InspectorTab = "region" | "program" | "bank";

/**
 * The first key to add a drum kit's keys on: the key after the program's
 * highest key. A program without regions, or one that reaches key 127, gets
 * 36 (C2) instead.
 */
export function nextKey(program: BankProgram): number {
  const high = Math.max(-1, ...program.regions.map(region => region.keys[1]));
  return high >= 0 && high < 127 ? high + 1 : 36;
}

/**
 * The tab that Details shows when tab is picked. Without a program only the
 * Bank tab has something to show. A program without regions shows the
 * Program tab in place of the Region tab.
 */
export function shownTab(tab: InspectorTab, program: BankProgram | null): InspectorTab {
  if (!program) {
    return "bank";
  }

  return tab === "region" && !program.regions.length ? "program" : tab;
}

// The highest program number the host takes. Keep in sync with PROGRAMS in
// pysar_core's bank_edits.
const LAST_PROGRAM = 0xffff;

/**
 * The lowest and highest number a program may move to, both included.
 * JAudio banks give drum sets a range of numbers of their own.
 */
export function programRange(details: BankDetails, program: BankProgram): [number, number] {
  const numbers = details.programNumbers;
  if (numbers) {
    return program.kind === "drum set" ? numbers.drumSets : numbers.instruments;
  }

  return [0, LAST_PROGRAM];
}

/**
 * The number that Duplicate gives a copy of program: the first free number
 * after the program's own. Past the end of the program's range, the search
 * starts again at the range's start.
 */
export function firstFreeProgram(details: BankDetails, program: BankProgram): number {
  const used = new Set(details.programs.map(each => each.number));
  const [low, high] = programRange(details, program);
  let free = program.number + 1;
  while (used.has(free)) {
    free++;
  }

  if (free > high) {
    free = low;
  }

  while (used.has(free) && free < high) {
    free++;
  }

  return free;
}
