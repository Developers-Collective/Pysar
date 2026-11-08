// Pure helpers for the Banks view (BanksView.tsx) over the host's banks (shared/banks.ts).
//
// Keys are 0-127 with C4 at 60, like the sequence keyboard. DS banks store each program's kind.
// Other platforms only store "key regions". The view tells a drum set (one instrument per key)
// from a key split by the regions' shape.
import type { BankDetails, BankEnvelope, BankKeyUse, BankProgram, BankRegion, BankRow, BankStores, BankUsage, BankWave, BankWaveArchive } from "../../shared/banks";
import { writeChip } from "../sounds/soundSearch";

export const KEYS = 128;
export const MAX_VELOCITY = 127;
/** Velocity the view's keys play, the sequence keyboard's default */
export const DEFAULT_VELOCITY = 96;
/** Sounds of a bank shown at first. Each Show More adds four times as many. */
export const SOUND_ROWS = 50;

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
/** Like C4 for 60 */
export const noteName = (key: number) => `${NOTE_NAMES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
export const isBlackKey = (key: number) => [1, 3, 6, 8, 10].includes(((key % 12) + 12) % 12);

/** Like C2–B3, or a single key */
export function keySpan([low, high]: readonly [number, number]): string {
  return low === high ? noteName(low) : `${noteName(low)}–${noteName(high)}`;
}

/** Like 0–63, null for the full range */
export function velocitySpan([low, high]: readonly [number, number]): string | null {
  if (low <= 0 && high >= MAX_VELOCITY) return null;
  return low === high ? `${low}` : `${low}–${high}`;
}

export type BankSortKey = "id" | "name" | "programs" | "waveArchives" | "sounds";
export interface BankSort { key: BankSortKey; descending: boolean }
export const DEFAULT_SORT: BankSort = { key: "id", descending: false };

/** Sort after a column heading is clicked. The same column flips direction. A new column sorts
    ascending, except counts start with the most. */
export function nextSort(sort: BankSort, key: BankSortKey): BankSort {
  if (sort.key === key) return { key, descending: !sort.descending };
  return { key, descending: key === "programs" || key === "sounds" };
}

/** Banks whose name, ID or wave archive names contain every word of query */
export function filterBanks(rows: readonly BankRow[], query: string): BankRow[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...rows];
  return rows.filter(row => {
    const text = [row.name, String(row.index), ...row.waveArchives.map(each => each.name)].join("\n").toLowerCase();
    return words.every(word => text.includes(word));
  });
}

/** Sorts with ties broken by ID. Sorting by programs puts banks with unreadable programs last. */
export function sortBanks(rows: readonly BankRow[], sort: BankSort): BankRow[] {
  const sign = sort.descending ? -1 : 1;
  const byKey = (a: BankRow, b: BankRow): number => {
    switch (sort.key) {
      case "id": return a.index - b.index;
      case "name": return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      case "programs": return (a.programs ?? 0) - (b.programs ?? 0);
      case "waveArchives": return waveArchivesText(a.waveArchives).localeCompare(waveArchivesText(b.waveArchives), undefined, { numeric: true });
      case "sounds": return a.sounds - b.sounds;
    }
  };
  return [...rows].sort((a, b) => {
    if (sort.key === "programs" && (a.programs === null) !== (b.programs === null)) return a.programs === null ? 1 : -1;
    return sign * byKey(a, b) || a.index - b.index;
  });
}

/** Wave archive names for the list, or "Its own" when the bank's file carries its waves (Wii) */
export function waveArchivesText(waveArchives: readonly BankWaveArchive[]): string {
  if (!waveArchives.length) return "";
  if (waveArchives.every(each => each.own)) return "Its own";
  return waveArchives.map(each => each.name).join(", ");
}

/** Tooltip for a bank's wave archives */
export function waveArchivesTitle(waveArchives: readonly BankWaveArchive[]): string {
  if (!waveArchives.length) return "Plays from no wave archive";
  if (waveArchives.every(each => each.own)) {
    const named = waveArchives.map(each => each.index === null ? each.name.toLowerCase() : `wave archive ${each.index}`).join(", ");
    return `The bank's file carries its waves (${named})`;
  }
  return `Plays waves of ${waveArchives.map(each => each.name).join(", ")}`;
}

/** Sound-list search for the sounds that play a bank (the bank: chip in soundSearch.ts) */
export const bankSoundsQuery = (name: string) => writeChip({ key: "bank", value: name });

/** Sounds of a bank shown after more presses of Show More */
export const soundsShown = (total: number, more: number) => Math.min(total, SOUND_ROWS * (1 + 4 * more));

/** hint explains a label inferred from the regions. velocities says it also splits by velocity. */
export interface ProgramKindLabel { label: string; hint: string | null; velocities: boolean }

/** One key range of a program, with the velocity regions that play there */
export interface KeyRegion { keys: [number, number]; regions: BankRegion[] }

/** Groups consecutive regions with the same key range */
export function keyRegions(program: BankProgram): KeyRegion[] {
  const regions: KeyRegion[] = [];
  for (const region of program.regions) {
    const last = regions.at(-1);
    if (last && last.keys[0] === region.keys[0] && last.keys[1] === region.keys[1]) last.regions.push(region);
    else regions.push({ keys: [region.keys[0], region.keys[1]], regions: [region] });
  }
  return regions;
}

const covers = (span: readonly [number, number], first: number, last: number) => span[0] <= first && span[1] >= last;

/** Whether any region covers only part of the velocity range */
export function splitsVelocities(program: BankProgram): boolean {
  return program.regions.some(region => !covers(region.velocities, 0, MAX_VELOCITY));
}

const KIND_LABELS: Record<string, string> = {
  single: "Single", psg: "PSG square", noise: "PSG noise", "direct pcm": "Direct PCM", null: "Null",
  "drum set": "Drum set", "key split": "Key split", "velocity split": "Velocity split",
};
const TOLD_BY_SHAPE = "The bank's file stores key regions, which a drum set and a key split both are: Pysar tells them by their regions";

/** The program's kind as stored in the bank. Files don't refine "key regions" further. Those
    count as a drum set when every key range is a single key, else a key split. */
export function programKind(program: BankProgram): ProgramKindLabel {
  const velocities = splitsVelocities(program) && program.kind !== "velocity split";
  const keys = keyRegions(program);
  const byShape = () => keys.length > 1 && keys.every(region => region.keys[0] === region.keys[1]) ? "Drum set" : "Key split";
  if (program.kind === "key regions") return { label: byShape(), hint: TOLD_BY_SHAPE, velocities };
  if (program.kind !== null) return { label: KIND_LABELS[program.kind] ?? program.kind, hint: null, velocities };
  // pysar_core gives no kind for this program
  const single = keys.length === 1 && covers(keys[0]!.keys, 0, KEYS - 1);
  return { label: single ? "Single" : byShape(), hint: null, velocities };
}

/** Lowest and highest key a program plays, null without regions */
export function programKeys(program: BankProgram): [number, number] | null {
  if (!program.regions.length) return null;
  return [Math.min(...program.regions.map(region => region.keys[0])), Math.max(...program.regions.map(region => region.keys[1]))];
}

/** The region that plays key at velocity, or null. Mirrors the game's lookup: the first key
    region with the key, then its first velocity region with the velocity. */
export function regionAt(program: BankProgram | null, key: number, velocity: number): BankRegion | null {
  const keys = program ? keyRegions(program).find(region => key >= region.keys[0] && key <= region.keys[1]) : undefined;
  return keys?.regions.find(region => velocity >= region.velocities[0] && velocity <= region.velocities[1]) ?? null;
}

/** For each of the 128 keys, the index of the key region that plays it (-1 for none). The
    keyboard uses it to mark where regions start and end. */
export function keyRegionMap(program: BankProgram | null): number[] {
  const map = Array.from({ length: KEYS }, () => -1);
  if (!program) return map;
  keyRegions(program).forEach((region, place) => {
    for (let key = Math.max(0, region.keys[0]); key <= Math.min(KEYS - 1, region.keys[1]); key++) if (map[key] === -1) map[key] = place;
  });
  return map;
}

/** Key a region's play button plays: its root key clamped to the region's keys */
export const auditionKey = (region: BankRegion) => Math.max(region.keys[0], Math.min(region.keys[1], region.rootKey));

/** Velocity a region's play button plays: preferred clamped to the region's range, at least 1 */
export const auditionVelocity = (region: BankRegion, preferred = DEFAULT_VELOCITY) =>
  Math.max(1, Math.max(region.velocities[0], Math.min(region.velocities[1], preferred)));

/** Which instrument fields a platform's banks store. DS banks have no hold, tune, volume,
    alternate assign or velocity splits. */
export function platformStores(platform: string) {
  const ds = platform === "DS";
  return { hold: !ds, tune: !ds, volume: !ds, alternateAssign: !ds, velocities: !ds };
}

/** A wave's name in a region row: archive name and index, the index alone for the bank's own
    archive, or the DS's PSG square or noise */
export function waveLabel(wave: BankWave | undefined, number?: number): string {
  if (!wave) return `Wave ${number ?? "?"}`;
  if (wave.kind === "noise") return "PSG noise";
  if (wave.kind === "psg") return wave.duty === 7 ? "PSG square, silent" : `PSG square ${((wave.duty ?? 3) + 1) * 12.5}%`;
  if (wave.index === null || !wave.waveArchive) return `Wave ${wave.number}`;
  return wave.waveArchive.own ? `Wave #${wave.index}` : `${wave.waveArchive.name} #${wave.index}`;
}

/** Secondary wave info: rate, length, loop and channels */
export function waveDetail(wave: BankWave | undefined): string {
  if (!wave) return "";
  if (wave.kind === "psg") return "A square wave of the DS's sound hardware, which plays no wave of a wave archive";
  if (wave.kind === "noise") return "The noise of the DS's sound hardware, which plays no wave of a wave archive";
  if (wave.error) return wave.error;
  const parts: string[] = [];
  if (wave.sampleRate) parts.push(`${wave.sampleRate.toLocaleString("en-US")} Hz`);
  if (wave.sampleRate && wave.sampleCount !== null) parts.push(formatSeconds(wave.sampleCount / wave.sampleRate));
  if (wave.loops) parts.push("loops");
  if (wave.channels && wave.channels > 1) parts.push(wave.channels === 2 ? "stereo" : `${wave.channels} channels`);
  if (wave.waveArchive) parts.push(wave.waveArchive.own ? `in the bank's own ${wave.waveArchive.index === null ? "raw wave data" : `wave archive ${wave.waveArchive.index}`}`
    : `in ${wave.waveArchive.name}`);
  return parts.join(" · ");
}

/** A length in seconds, like 0.18 s or 12 s */
export function formatSeconds(seconds: number): string {
  if (seconds < 0.01) return `${Math.round(seconds * 1000)} ms`;
  return `${seconds.toLocaleString("en-US", { maximumFractionDigits: seconds < 10 ? 2 : 0 })} s`;
}

/** tune is a pitch ratio, shown in cents like +12 ¢. null when unset or about 0. */
export function formatTune(tune: number): string | null {
  if (!(tune > 0)) return null;
  const cents = 1200 * Math.log2(tune);
  if (Math.abs(cents) < 0.05) return null;
  const rounded = Math.abs(cents) >= 10 ? Math.round(cents) : Math.round(cents * 10) / 10;
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toLocaleString("en-US")} ¢`;
}

/** Pan 0-127 around 64, like L20 or R8. null for center. */
export function formatPan(pan: number): string | null {
  if (pan === 64) return null;
  return pan < 64 ? `L${64 - pan}` : `R${pan - 64}`;
}

/** Like A 127 · H 0 · D 115 · S 0 · R 127, without H where the platform stores none */
export function envelopeText(envelope: BankEnvelope, platform: string): string {
  const parts: [string, number][] = [["A", envelope.attack], ["H", envelope.hold], ["D", envelope.decay], ["S", envelope.sustain], ["R", envelope.release]];
  return parts.filter(([part]) => part !== "H" || platformStores(platform).hold).map(([part, value]) => `${part} ${value}`).join(" · ");
}

/** Short tags for a region's tune, volume, pan, play-out and alternate assign */
export function regionExtras(region: BankRegion, platform: string): string[] {
  const stores = platformStores(platform);
  const extras: string[] = [];
  const tune = stores.tune ? formatTune(region.tune) : null;
  if (tune) extras.push(tune);
  if (stores.volume && region.volume !== 127) extras.push(`Vol ${region.volume}`);
  const pan = formatPan(region.pan);
  if (pan) extras.push(`Pan ${pan}`);
  if (region.ignoresNoteOff) extras.push("Plays out");
  if (stores.alternateAssign && region.alternateAssign) extras.push(`Cuts group ${region.alternateAssign}`);
  return extras;
}

/** One-line summary: program, wave and PSG wave counts */
export function bankSummary(details: BankDetails): string {
  const archived = details.waves.filter(wave => wave.kind === "wave").length;
  const psg = details.waves.length - archived;
  const parts = [`${details.programs.length.toLocaleString("en-US")} ${details.programs.length === 1 ? "program" : "programs"}`,
    `${archived.toLocaleString("en-US")} ${archived === 1 ? "wave" : "waves"}`];
  if (psg) parts.push(`${psg} of the PSG`);
  return parts.join(" · ");
}

/** Whether a region keeps its release.

    ignores is the form's "Plays to the end", "mixed" while the picked regions keep their own. */
export function keepsRelease(stores: BankStores, region: BankRegion, ignores: boolean | "mixed"): boolean {
  return stores.releaseToEnd !== false || !(ignores === "mixed" ? region.ignoresNoteOff : ignores);
}

/** How many of the picked regions keep their release */
export function releaseKept(stores: BankStores, regions: readonly BankRegion[], ignores: boolean | "mixed"): "all" | "some" | "none" {
  const kept = regions.filter(region => keepsRelease(stores, region, ignores)).length;
  return kept === regions.length ? "all" : kept ? "some" : "none";
}

/** Like "Shares its file with bank 34", null if no other bank plays the bank's file */
export function sharedFileText(details: Pick<BankDetails, "sharesFileWith">): string | null {
  const others = details.sharesFileWith ?? [];
  if (!others.length) return null;
  if (others.length > 3) return `Shares its file with ${others.length} other banks`;
  const listed = others.map(String);
  const names = listed.length === 1 ? listed[0] : `${listed.slice(0, -1).join(", ")} and ${listed[listed.length - 1]}`;
  return `Shares its file with bank${others.length === 1 ? "" : "s"} ${names}`;
}

/** A bank's waves keyed by number */
export function wavesByNumber(details: BankDetails | null): Map<number, BankWave> {
  return new Map((details?.waves ?? []).map(wave => [wave.number, wave]));
}

/** A tune ratio as whole semitones and the cents left, like 1.5 as 7 and +2 */
export function tuneParts(tune: number): { semitones: number; cents: number } {
  const total = tune > 0 ? 1200 * Math.log2(tune) : 0;
  const semitones = Math.round(total / 100);
  return { semitones, cents: Math.round((total - semitones * 100) * 10) / 10 };
}

/** The tune ratio of semitones and cents */
export const tuneOf = (semitones: number, cents: number) => 2 ** ((semitones * 100 + cents) / 1200);

/** Every key the regions at indexes play */
export function regionKeys(program: BankProgram | null, indexes: Iterable<number>): Set<number> {
  const keys = new Set<number>();
  for (const index of indexes) {
    const region = program?.regions[index];
    if (region) for (let key = region.keys[0]; key <= region.keys[1]; key++) keys.add(key);
  }
  return keys;
}

/** Drum sets show as a list of their keys rather than on the map */
export const listsKeys = (program: BankProgram) => programKind(program).label === "Drum set";

/** The value every item has, or undefined when they differ or there are none */
export function shared<T>(values: readonly T[]): T | undefined {
  const first = values[0];
  return values.length && values.every(value => value === first) ? first : undefined;
}

/** Indexes picked by a click on index: alone, toggled with ⌘/Ctrl, or the range from the last
    picked with Shift */
export function pickRegions(picked: readonly number[], index: number, { toggle = false, range = false } = {}): number[] {
  if (range && picked.length) {
    const from = picked.at(-1)!;
    const [low, high] = from <= index ? [from, index] : [index, from];
    const span = Array.from({ length: high - low + 1 }, (_, step) => low + step);
    return [...picked.filter(each => !span.includes(each)), ...span];
  }
  if (toggle) return picked.includes(index) ? picked.filter(each => each !== index) : [...picked, index];
  return [index];
}

// Piano geometry, in white key widths. A black key lies over the white keys beside it.
const BLACK_WIDTH = .64;
// How far a black key reaches over the white key before it
const BLACK_OFFSET = .32;

/** Each key's place on the strip and the strip's width, in white key widths */
export const PIANO_KEYS: { keys: readonly { key: number; black: boolean; left: number; width: number }[]; width: number } = (() => {
  let whites = 0;
  const keys = Array.from({ length: KEYS }, (_, key) => {
    const black = isBlackKey(key);
    return black ? { key, black, left: whites - BLACK_OFFSET, width: BLACK_WIDTH } : { key, black, left: whites++, width: 1 };
  });
  return { keys, width: whites };
})();

/** White key width in px the keys start at, before a program is fitted */
export const DEFAULT_WHITE = 13;
/** Widest white key in px. An octave is about 400 px then. */
export const MAX_WHITE = 56;
// Narrowest white key in px, however small the window
const MIN_WHITE = 4;
// Fitting shows at least an octave, with a key of room on each side
const FIT_KEYS = 12;
const FIT_ROOM = 1;

/** Where key's column starts on a strip of white keys white px wide. Key 128 is the strip's end.
    Columns follow the top of the keys: a black key's own width, and a white key's part beside
    them. A range of keys spans from its first key's edge to the edge of the key after its last. */
export function keyEdge(key: number, white: number): number {
  if (key >= KEYS) return PIANO_KEYS.width * white;
  const own = PIANO_KEYS.keys[Math.max(0, key)]!;
  const before = PIANO_KEYS.keys[key - 1];
  return (!own.black && before?.black ? before.left + before.width : own.left) * white;
}

/** The key whose column holds x on a strip of white keys white px wide */
export function keyAt(x: number, white: number): number {
  if (x < 0) return 0;
  for (let key = 0; key < KEYS; key++) if (x < keyEdge(key + 1, white)) return key;
  return KEYS - 1;
}

/** The column edge nearest x, as the key it starts (0-128). Edges of a dragged range land there. */
export function nearestEdge(x: number, white: number): number {
  const key = keyAt(x, white);
  return x - keyEdge(key, white) > keyEdge(key + 1, white) - x ? key + 1 : key;
}

/** White key width for a view width px wide: at least what fills it with the whole keyboard */
export function clampWhite(white: number, width: number): number {
  const least = Math.max(MIN_WHITE, width / PIANO_KEYS.width);
  return Math.max(least, Math.min(Math.max(least, MAX_WHITE), white));
}

/** Zoom factor of the keys' zoom buttons */
export const ZOOM_STEP = 1.5;
// How fast the wheel zooms per pixel. Pinches come as ⌃-wheel steps.
const PINCH_SPEED = .012;
const WHEEL_SPEED = .004;
const LINE_PIXELS = 16;

/** The zoom factor of one ⌘- or Ctrl-wheel event. A mouse wheel's notch zooms by at most ZOOM_STEP. */
export function wheelZoom(event: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey" | "metaKey">): number {
  const pixels = event.deltaMode === 1 ? event.deltaY * LINE_PIXELS : event.deltaY;
  const most = Math.log(ZOOM_STEP);
  return Math.exp(Math.max(-most, Math.min(most, -pixels * (event.ctrlKey && !event.metaKey ? PINCH_SPEED : WHEEL_SPEED))));
}

/** scrollLeft clamped to the strip */
export const clampScroll = (scroll: number, white: number, width: number) =>
  Math.max(0, Math.min(PIANO_KEYS.width * white - width, scroll));

/** scrollLeft that keeps what's under x (px from the view's left) in place when white changes to next */
export const zoomScroll = (scroll: number, x: number, white: number, next: number) => (scroll + x) / white * next - x;

/** White key width and scrollLeft that show keys in a view width px wide, centered. At least an
    octave shows. null keys show the whole keyboard. */
export function fitKeys(keys: readonly [number, number] | null, width: number): { white: number; scroll: number } {
  let [low, high] = keys ?? [0, KEYS - 1];
  const short = FIT_KEYS - (high - low + 1);
  if (short > 0) {
    low -= Math.floor(short / 2);
    high += Math.ceil(short / 2);
  }
  low = Math.max(0, low - FIT_ROOM);
  high = Math.min(KEYS - 1, high + FIT_ROOM);
  const span = keyEdge(high + 1, 1) - keyEdge(low, 1);
  const white = clampWhite(width / span, width);
  const scroll = keyEdge(low, white) - (width - span * white) / 2;
  return { white, scroll: clampScroll(scroll, white, width) };
}

/** A white key's label at a zoom: C keys always, every white key once there's room */
export function keyLabel(key: number, white: number): string | null {
  if (isBlackKey(key)) return null;
  return key % 12 === 0 || white >= 22 ? noteName(key) : null;
}

/** Index of the region that plays key at velocity, or -1. Mirrors regionAt. */
export function regionIndexAt(program: BankProgram | null, key: number, velocity: number): number {
  const region = regionAt(program, key, velocity);
  return region && program ? program.regions.indexOf(region) : -1;
}

/** What WAV files dropped on a program do: play in the region hit, or in all picked regions when
    it's one of them. On keys nothing plays they add a key each from the key hit on (a kit). */
export type WaveDrop = { kind: "regions"; regions: number[] } | { kind: "kit"; key: number };

/** The drop for a hit on a region, or on a key at a velocity. null where the key plays something,
    just not at that velocity. */
export function waveDrop(program: BankProgram, hit: { region: number } | { key: number; velocity: number },
  picked: readonly number[]): WaveDrop | null {
  const index = "region" in hit ? hit.region : regionIndexAt(program, hit.key, hit.velocity);
  if (index >= 0 && program.regions[index]) {
    return { kind: "regions", regions: picked.includes(index) ? [...picked].sort((a, b) => a - b) : [index] };
  }
  if ("region" in hit || program.regions.some(region => hit.key >= region.keys[0] && hit.key <= region.keys[1])) return null;
  return { kind: "kit", key: hit.key };
}

/** Like "Play on C2–B2" or "Add keys from C4" */
export function waveDropText(program: BankProgram, drop: WaveDrop): string {
  if (drop.kind === "kit") return `Add keys from ${noteName(drop.key)}`;
  if (drop.regions.length > 1) return `Play on ${drop.regions.length} regions`;
  const region = program.regions[drop.regions[0]!];
  const vel = region ? velocitySpan(region.velocities) : null;
  return region ? `Play on ${keySpan(region.keys)}${vel ? ` at velocity ${vel}` : ""}` : "Play here";
}

/** How a program's keys and regions are played by the bank's sequences (BankUsage) */
export interface ProgramUsage {
  /** By key, only the keys they play */
  keys: ReadonlyMap<number, BankKeyUse>;
  sounds: readonly string[];
  /** Notes per region index. A key's notes count for each region its velocities reach. */
  regionNotes: readonly number[];
  /** Played keys per region index, counted like regionNotes */
  regionKeys: readonly number[];
  /** The most notes of any key */
  most: number;
  /** False when some sequences couldn't be read or play keys of it their code doesn't tell.
      Nothing counts as unused then. */
  complete: boolean;
  /** Sounds that may also play the bank, since the game picks their bank (BankUsage.uncertain) */
  uncertain: readonly string[];
}

/** program's part of usage, or null while usage is missing */
export function programUsage(usage: BankUsage | null | undefined, program: BankProgram | null): ProgramUsage | null {
  if (!usage || !program) return null;
  const use = usage.programs[String(program.number)];
  const keys = new Map((use?.keys ?? []).filter(each => each.notes > 0).map(each => [each.key, each]));
  const regionNotes = program.regions.map(() => 0);
  const regionKeys = program.regions.map(() => 0);
  const ranges = keyRegions(program);
  for (const each of keys.values()) {
    // The game plays the first key range with the key, like regionAt
    const range = ranges.find(region => each.key >= region.keys[0] && each.key <= region.keys[1]);
    for (const region of range?.regions ?? []) {
      if (region.velocities[0] > each.velocities[1] || region.velocities[1] < each.velocities[0]) continue;
      const index = program.regions.indexOf(region);
      regionNotes[index]! += each.notes;
      regionKeys[index]!++;
    }
  }
  const most = Math.max(0, ...[...keys.values()].map(each => each.notes));
  return { keys, sounds: use?.sounds ?? [], regionNotes, regionKeys, most, complete: usage.complete && use?.complete !== false,
    uncertain: usage.uncertain ?? [] };
}

/** Whether the bank's sequences never play region index. Never true for incomplete usage. */
export const regionUnused = (usage: ProgramUsage | null, index: number) => Boolean(usage?.complete && usage.regionNotes[index] === 0);

/** Whether the bank's sequences never play program. Never true for incomplete usage. */
export function programUnused(usage: BankUsage | null | undefined, program: BankProgram): boolean {
  if (!usage?.complete) return false;
  return !usage.programs[String(program.number)]?.keys.some(each => each.notes > 0);
}

/** How strongly to tint something played notes times: 0 for never and 1 for the most played */
export function usageLevel(notes: number, most: number): number {
  if (notes <= 0 || most <= 0) return 0;
  return Math.round((.3 + .7 * Math.log1p(notes) / Math.log1p(most)) * 100) / 100;
}

/** Like "SEQ_A", "SEQ_A and SEQ_B" or "SEQ_A, SEQ_B and 3 more" */
export function soundsText(sounds: readonly string[]): string {
  if (sounds.length <= 2) return sounds.join(" and ");
  return `${sounds.slice(0, 2).join(", ")} and ${sounds.length - 2} more`;
}

/** Like "SE_A and 16 more may also play the bank", null for none */
export const uncertainText = (sounds: readonly string[]) => sounds.length ? `${soundsText(sounds)} may also play the bank.` : null;

/** Like "played 34 times by SEQ_X". Names the sound only when it's the program's one. */
export function playedText(notes: number, sounds: readonly string[] = []): string {
  const times = notes === 1 ? "once" : `${notes.toLocaleString("en-US")} times`;
  return `played ${times}${sounds.length === 1 ? ` by ${sounds[0]}` : ""}`;
}

/** What plays a key, like "C4 · WAVE_SE #3 · played 34 times". Usage adds how often it's played. */
export function keyText(program: BankProgram | null, key: number, velocity: number, waves: ReadonlyMap<number, BankWave>,
  usage: ProgramUsage | null): string {
  const region = regionAt(program, key, velocity);
  const parts = [noteName(key)];
  if (region) parts.push(waveLabel(waves.get(region.wave), region.wave));
  else parts.push(program && keyRegionMap(program)[key]! >= 0 ? "nothing plays at this velocity" : "nothing plays");
  const use = usage?.keys.get(key);
  if (use) parts.push(playedText(use.notes, usage!.sounds));
  else if (usage?.complete && region) parts.push("never played");
  return parts.join(" · ");
}

/** Region index arrow keys move to from index. Left and right go to the key range beside it, to
    the region nearest in velocity. Up and down go to the louder or softer region of the same keys.
    A program that doesn't split by velocity moves up and down like left and right. */
export function nextRegion(program: BankProgram, index: number, key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End"): number {
  const count = program.regions.length;
  if (!count) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const region = program.regions[index];
  if (!region) return 0;
  if (!splitsVelocities(program) && (key === "ArrowUp" || key === "ArrowDown")) key = key === "ArrowUp" ? "ArrowLeft" : "ArrowRight";
  const ranges = keyRegions(program);
  const place = ranges.findIndex(range => range.regions.includes(region));
  if (key === "ArrowUp" || key === "ArrowDown") {
    const layers = [...ranges[place]!.regions].sort((a, b) => a.velocities[0] - b.velocities[0]);
    const next = layers[layers.indexOf(region) + (key === "ArrowUp" ? 1 : -1)];
    return next ? program.regions.indexOf(next) : index;
  }
  const beside = ranges[place + (key === "ArrowRight" ? 1 : -1)];
  if (!beside) return index;
  const middle = (region.velocities[0] + region.velocities[1]) / 2;
  const nearest = [...beside.regions].sort((a, b) =>
    Math.abs((a.velocities[0] + a.velocities[1]) / 2 - middle) - Math.abs((b.velocities[0] + b.velocities[1]) / 2 - middle))[0]!;
  return program.regions.indexOf(nearest);
}
