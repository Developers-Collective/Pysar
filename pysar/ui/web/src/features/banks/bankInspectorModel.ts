// What the Banks view's Details panel shows for the picked regions: their
// shared settings as a draft, the length of their wave and their usage line.
// The panel's props and the edits it asks the view for are typed here too.

import type { ArchiveDocument } from "../../../shared/archives";
import type {
  BankDetails,
  BankProgram,
  BankRegion,
  BankStores,
  BankUsage,
  BankWave,
  BankWaveChoice,
  BankWavePick,
  JAudioEffect,
} from "../../../shared/banks";
import { parseKey } from "../details/numberEntry";
import { type Draft } from "../details/soundSettingsModel";
import { numberOf } from "../details/wave/WaveFields";
import { ENVELOPE, PARTS } from "./bankRegionFields";
import { releaseKept, shared, tuneOf, tuneParts, velocitySpan } from "./banksModel";
import { noReleaseLock, playedOn, regionsUnplayed } from "./banksWords";
import { programUsage, regionUnused } from "./bankUsageModel";

/**
 * Which region settings the program stores. A JAudio program has a set of its
 * own. Other programs use the platform's set.
 */
export const storesOf = (details: BankDetails, program: BankProgram): BankStores => program.stores ?? details.stores;

/**
 * The result of a structure change from bankEdits.ts. That's the program's
 * new regions and the indexes of the picked ones, or the error that refused
 * the change.
 */
export type Structured = { regions: BankRegion[]; picked: number[] } | { error: string };

/** Bank edits available from the Details panel. */
export interface BankCommands {
  /**
   * Save a structure change of the picked program as one edit named action,
   * like "Split a region". A refused change shows its error instead.
   */
  change(result: Structured, action: string): void;
  removeProgram(): Promise<void>;
  moveProgram(to: number, copy: boolean): Promise<void>;

  /** Assign a wave from the bank's wave archives to the selected regions. */
  setWave(pick: BankWavePick): void;

  /** Choose an audio file and assign it to the selected regions. */
  importWave(): void;

  /**
   * Replace a wave's stored audio for every region and sound that plays the
   * wave.
   */
  replaceAudio(wave: BankWave): void;

  /** Copy the selected program to the app-wide program clipboard. */
  copyProgram(): void;

  /**
   * Asks for audio files and adds one key per file to the picked program.
   * The first file goes on startKey and the next ones on the keys above it.
   */
  importKit(startKey: number): void;
}

/** The bank's file actions that the Bank tab offers. */
export interface BankFileActions {
  busy: boolean;
  exportBank(): Promise<void>;
  importSoundFont(): Promise<void>;
}

/**
 * The props of the Banks view's Details panel. The panel shows the same
 * picked program and regions as the map.
 */
export interface BankInspectorProps {
  archive: ArchiveDocument;
  details: BankDetails;
  program: BankProgram | null;
  picked: number[];
  waves: ReadonlyMap<number, BankWave>;
  onPick(indexes: number[]): void;
  commands: BankCommands | null;

  /** All waves available to the bank, or null until the host lists them. */
  choices: BankWaveChoice[] | null;

  /**
   * Program usage by the bank's sequences. Null until the host answers or
   * when usage is unavailable.
   */
  usage?: BankUsage | null;
}

/**
 * The form's starting draft for the picked regions. A setting that all the
 * regions share shows its value. A setting that differs starts empty. Each
 * region then keeps its own value unless the user types one in.
 */
export function baselineOf(regions: readonly BankRegion[]): Draft {
  const text = (values: readonly number[]) => {
    const value = shared(values);
    return value === undefined ? "" : String(value);
  };
  const tunes = regions.map(region => tuneParts(region.tune));
  const ignores = shared(regions.map(region => region.ignoresNoteOff));
  const draft: Draft = {
    rootKey: text(regions.map(region => region.rootKey)),
    semitones: text(tunes.map(tune => tune.semitones)),
    cents: text(tunes.map(tune => tune.cents)),
    volume: text(regions.map(region => region.volume)),
    pan: text(regions.map(region => region.pan)),
    surroundPan: text(regions.map(region => region.surroundPan ?? 0)),
    alternateAssign: text(regions.map(region => region.alternateAssign)),
    interpolation: text(regions.map(region => region.interpolation)),
    ignoresNoteOff: ignores === undefined ? "mixed" : ignores,
  };
  for (const part of PARTS) {
    draft[`entry.${part}`] = text(regions.map(region => region.envelope[part]));
  }
  return draft;
}

/** Return effects shared by every region, or null when they differ. */
export function sharedEffects(regions: readonly BankRegion[]): JAudioEffect[] | null {
  const first = regions[0]?.effects ?? [];
  return regions.every(region => JSON.stringify(region.effects ?? []) === JSON.stringify(first)) ? first : null;
}

/**
 * The draft's "Plays to the end" setting. "mixed" means that each picked
 * region keeps its own value.
 */
export const playsToEnd = (draft: Draft): boolean | "mixed" =>
  typeof draft.ignoresNoteOff === "boolean" ? draft.ignoresNoteOff : "mixed";

/** The number in the draft's field key. The root key also takes a note name. */
export const valueOf = (draft: Draft, key: string) =>
  key === "rootKey" ? parseKey(String(draft[key] ?? "")) : numberOf(draft, key);

/**
 * How long the regions' wave plays in ms. pitch is the playback rate, 1 for
 * the wave's own speed.
 *
 * Returns null when the regions play different waves. Also null when the
 * wave loops or its length isn't known.
 */
export function waveEnd(
  regions: readonly BankRegion[],
  waves: ReadonlyMap<number, BankWave>,
  pitch: number,
): number | null {
  const number = shared(regions.map(region => region.wave));
  const wave = number === undefined ? undefined : waves.get(number);
  if (!wave || wave.kind !== "wave" || wave.loops !== false || !wave.sampleRate || !wave.sampleCount || !(pitch > 0)) {
    return null;
  }

  return ((wave.sampleCount / wave.sampleRate) * 1000) / pitch;
}

/**
 * Format selected regions' usage, like "Played on 3 keys (120 notes)". unplayed
 * is true for "Unused" and "Nothing plays 2 of them".
 *
 * Returns null when the usage counts no key that plays the regions.
 */
export function regionsPlayed(
  usage: BankUsage,
  program: BankProgram,
  regions: readonly BankRegion[],
): { text: string; unplayed: boolean } | null {
  const use = programUsage(usage, program);
  const indexes = regions.map(region => program.regions.indexOf(region));
  const silent = indexes.filter(index => regionUnused(use, index)).length;
  if (silent === regions.length) {
    return { text: regions.length > 1 ? "Unused" : "Unused", unplayed: true };
  }

  if (silent) {
    return { text: regionsUnplayed(silent), unplayed: true };
  }

  const keys = indexes.reduce((sum, index) => sum + (use?.regionKeys[index] ?? 0), 0);
  const notes = indexes.reduce((sum, index) => sum + (use?.regionNotes[index] ?? 0), 0);
  if (!keys) {
    return null;
  }

  // Velocity layers share key counts, so summing their notes would overcount.
  const layered = regions.some(region => velocitySpan(region.velocities) !== null);
  return { text: playedOn(keys, layered ? null : notes), unplayed: false };
}

/** Derived display values for RegionForm from the current draft and regions. */
export function regionFormView(
  details: BankDetails,
  program: BankProgram,
  regions: readonly BankRegion[],
  waves: ReadonlyMap<number, BankWave>,
  draft: Draft,
  baseline: Draft,
) {
  const stores = storesOf(details, program);
  const first = regions[0]!;
  const own = tuneParts(first.tune);
  const semitones = valueOf(draft, "semitones");
  const cents = valueOf(draft, "cents");
  const releases = releaseKept(stores, regions, playsToEnd(draft));

  return {
    stores,
    first,
    own,
    root: valueOf(draft, "rootKey"),
    semitones,
    cents,
    volume: valueOf(draft, "volume"),
    pan: valueOf(draft, "pan"),
    surround: valueOf(draft, "surroundPan"),
    group: valueOf(draft, "alternateAssign"),
    interpolation: String(draft.interpolation ?? ""),
    mixed: (key: string) => (baseline[key] === "" && draft[key] === "" ? "Mixed" : undefined),
    envelopeSpecs: ENVELOPE.filter(spec => stores.hold || spec.key !== "entry.hold"),
    end: waveEnd(regions, waves, tuneOf(semitones ?? own.semitones, cents ?? own.cents)),
    variants: regions.length > 1 ? regions.map(region => region.envelope) : undefined,
    releases,
    locks: releases === "none" ? { release: noReleaseLock(details.platform) } : undefined,
    sharedKeys:
      stores.envelope === "release" &&
      regions.some(region => program.regions.filter(other => other.keys[0] === region.keys[0]).length > 1),
    hasPlayingGroup: stores.playsToEnd !== false || stores.alternateAssign || stores.interpolation,
  };
}
