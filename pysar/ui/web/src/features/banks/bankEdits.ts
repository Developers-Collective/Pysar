import type { BankProgram, BankRegion, BankStores } from "../../../shared/banks";
import { KEYS, keyRegions, MAX_VELOCITY, noteName, programKind } from "./banksModel";
import {
  CHOOSE_HIGHER_VELOCITY,
  CHOOSE_LATER_KEY,
  CHOOSE_REGION_KEY,
  CHOOSE_REGION_VELOCITY,
  DELETE_PROGRAM_REGIONS,
  DS_VELOCITY_SPLIT,
  dsKeySplitLimit,
  keyRange,
  REGION_UNAVAILABLE,
  regionOccupied,
  SINGLE_KEY_SPLIT,
  SINGLE_VELOCITY_SPLIT,
} from "./banksWords";

/** Updated regions and the indices to select in the resulting list. */
export interface RegionsEdited {
  regions: BankRegion[];
  picked: number[];
}
export type RegionEdit = RegionsEdited | { error: string };
export type Edge = "low" | "high";

/**
 * The most key ranges that a DS key split can store. A gap before or between
 * its regions takes up one key range too.
 */
export const DS_KEY_SPLIT_RANGES = 8;

const MISSING = { error: REGION_UNAVAILABLE };
const NO_VELOCITIES = DS_VELOCITY_SPLIT;

type Span = [number, number];
const sameKeys = (a: BankRegion, b: BankRegion) => a.keys[0] === b.keys[0] && a.keys[1] === b.keys[1];
const inSpan = (span: readonly [number, number], value: number) => value >= span[0] && value <= span[1];
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, Math.round(value)));
const byRange = (a: BankRegion, b: BankRegion) =>
  a.keys[0] - b.keys[0] ||
  a.keys[1] - b.keys[1] ||
  a.velocities[0] - b.velocities[0] ||
  a.velocities[1] - b.velocities[1];
const copy = (region: BankRegion, changes: Partial<BankRegion>): BankRegion => ({
  ...region,
  envelope: { ...region.envelope },
  ...changes,
});

/**
 * How many key ranges a DS key split needs to store regions. Each gap before
 * or between the regions counts as one more key range. The DS fills a gap
 * with a null instrument.
 */
export function dsKeyRanges(regions: readonly BankRegion[]): number {
  let ranges = 0;
  let next = 0;
  for (const { keys } of keyRegions({ number: 0, kind: null, regions: [...regions].sort(byRange) })) {
    if (keys[0] > next) {
      ranges++;
    }
    ranges++;
    next = keys[1] + 1;
  }
  return ranges;
}

/**
 * Why a platform can't store regions for program, or null if it can.
 *
 * Leave out stores to skip the check for velocity splits. Leave out platform
 * to skip the DS limit on key ranges. platform is BankDetails.platform.
 */
export function regionsProblem(
  program: BankProgram,
  regions: readonly BankRegion[],
  stores?: BankStores,
  platform?: string,
): string | null {
  if (
    stores &&
    !stores.velocities &&
    regions.some(region => region.velocities[0] > 0 || region.velocities[1] < MAX_VELOCITY)
  ) {
    return NO_VELOCITIES;
  }

  // A DS drum set stores one instrument per key, so only key splits have the
  // limit.
  if (platform === "DS" && program.kind !== "drum set" && dsKeyRanges(regions) > DS_KEY_SPLIT_RANGES) {
    return dsKeySplitLimit(DS_KEY_SPLIT_RANGES);
  }
  return null;
}

function finished(
  program: BankProgram,
  regions: BankRegion[],
  picked: readonly BankRegion[],
  stores?: BankStores,
  platform?: string,
): RegionEdit {
  const sorted = [...regions].sort(byRange);
  const problem = regionsProblem(program, sorted, stores, platform);
  if (problem) {
    return { error: problem };
  }

  return {
    regions: sorted,
    picked: picked
      .map(region => sorted.indexOf(region))
      .filter(index => index >= 0)
      .sort((a, b) => a - b),
  };
}

/** Find the first region covering key, or return -1. */
export function regionAtKey(program: BankProgram, key: number): number {
  return program.regions.findIndex(region => inSpan(region.keys, key));
}

/**
 * The index in keyRegions(program) of the key range that holds the region at
 * index, or -1 when there's no region at index.
 */
export function keyRegionOf(program: BankProgram, index: number): number {
  if (!program.regions[index]) {
    return -1;
  }

  let place = 0;
  for (let each = 1; each <= index; each++) {
    if (!sameKeys(program.regions[each]!, program.regions[each - 1]!)) {
      place++;
    }
  }
  return place;
}

/**
 * Splits the key range of the region at index in two. The upper key range
 * starts at key. Every velocity region of that key range splits the same way.
 * Picks both halves of the region at index.
 */
export function splitAtKey(program: BankProgram, index: number, key: number, platform?: string): RegionEdit {
  const region = program.regions[index];
  if (!region) {
    return MISSING;
  }

  const [low, high] = region.keys;
  if (low === high) {
    return { error: SINGLE_KEY_SPLIT };
  }

  if (!inSpan(region.keys, key)) {
    return { error: CHOOSE_REGION_KEY };
  }

  if (key === low) {
    return { error: CHOOSE_LATER_KEY };
  }

  const picked: BankRegion[] = [];
  const regions = program.regions.flatMap(each => {
    if (!sameKeys(each, region)) {
      return [each];
    }

    const halves = [copy(each, { keys: [low, key - 1] }), copy(each, { keys: [key, high] })];
    if (each === region) {
      picked.push(...halves);
    }
    return halves;
  });
  return finished(program, regions, picked, undefined, platform);
}

/**
 * Splits the region at index in two. The upper half starts at velocity. Picks
 * both halves.
 */
export function splitAtVelocity(program: BankProgram, index: number, velocity: number, stores: BankStores): RegionEdit {
  const region = program.regions[index];
  if (!region) {
    return MISSING;
  }

  if (!stores.velocities) {
    return { error: NO_VELOCITIES };
  }

  const [low, high] = region.velocities;
  if (low === high) {
    return { error: SINGLE_VELOCITY_SPLIT };
  }

  if (!inSpan(region.velocities, velocity)) {
    return { error: CHOOSE_REGION_VELOCITY };
  }

  if (velocity === low) {
    return { error: CHOOSE_HIGHER_VELOCITY };
  }

  const halves = [copy(region, { velocities: [low, velocity - 1] }), copy(region, { velocities: [velocity, high] })];
  return finished(
    program,
    program.regions.flatMap(each => (each === region ? halves : [each])),
    halves,
    stores,
  );
}

/**
 * Moves one edge of span to value and returns the new span with its new
 * neighbours. last is the highest value that a span may reach.
 *
 * A neighbour that the span runs into shrinks but keeps at least its far
 * value. The span keeps at least one value.
 */
function moveEdge(
  span: Span,
  before: Span | undefined,
  after: Span | undefined,
  edge: Edge,
  value: number,
  last: number,
) {
  if (edge === "low") {
    const low = clamp(value, before ? before[0] + 1 : 0, span[1]);
    return {
      span: [low, span[1]] as Span,
      before: before && before[1] >= low ? ([before[0], low - 1] as Span) : before,
      after,
    };
  }
  const high = clamp(value, span[0], after ? after[1] - 1 : last);
  return {
    span: [span[0], high] as Span,
    before,
    after: after && after[0] <= high ? ([high + 1, after[1]] as Span) : after,
  };
}

/**
 * Moves one edge of a key range to key. keyRegion is the key range's index in
 * keyRegions(program).
 *
 * A key range that the edge runs into shrinks. The edge stops before either
 * key range would be left without a key. Picks the regions of the moved key
 * range.
 */
export function moveKeyEdge(
  program: BankProgram,
  keyRegion: number,
  edge: Edge,
  key: number,
  platform?: string,
): RegionEdit {
  const ranges = keyRegions(program);
  const target = ranges[keyRegion];
  if (!target) {
    return MISSING;
  }

  const before = ranges[keyRegion - 1]?.keys;
  const after = ranges[keyRegion + 1]?.keys;
  const moved = moveEdge(target.keys, before, after, edge, key, KEYS - 1);
  const changes = new Map<string, Span>([[String(target.keys), moved.span]]);
  if (before && moved.before) {
    changes.set(String(before), moved.before);
  }
  if (after && moved.after) {
    changes.set(String(after), moved.after);
  }
  const picked: BankRegion[] = [];
  const regions = program.regions.map(region => {
    const keys = changes.get(String(region.keys));
    const changed =
      keys && (keys[0] !== region.keys[0] || keys[1] !== region.keys[1])
        ? copy(region, {
            keys,
          })
        : region;
    if (target.regions.includes(region)) {
      picked.push(changed);
    }
    return changed;
  });
  return finished(program, regions, picked, undefined, platform);
}

/**
 * Moves one edge of the velocity range of the region at index to velocity.
 *
 * A region of the same key range that the edge runs into shrinks. The edge
 * stops before either region would be left without a velocity. Picks the
 * moved region.
 */
export function moveVelocityEdge(
  program: BankProgram,
  index: number,
  edge: Edge,
  velocity: number,
  stores?: BankStores,
): RegionEdit {
  const region = program.regions[index];
  if (!region) {
    return MISSING;
  }

  const siblings = program.regions.filter(each => sameKeys(each, region)).sort(byRange);
  const place = siblings.indexOf(region);
  const before = siblings[place - 1];
  const after = siblings[place + 1];
  const moved = moveEdge(region.velocities, before?.velocities, after?.velocities, edge, velocity, MAX_VELOCITY);
  const changes = new Map<BankRegion, Span>([[region, moved.span]]);
  if (before && moved.before) {
    changes.set(before, moved.before);
  }
  if (after && moved.after) {
    changes.set(after, moved.after);
  }
  let picked = region;
  const regions = program.regions.map(each => {
    const velocities = changes.get(each);
    if (!velocities || (velocities[0] === each.velocities[0] && velocities[1] === each.velocities[1])) {
      return each;
    }

    const changed = copy(each, { velocities });
    if (each === region) {
      picked = changed;
    }
    return changed;
  });
  return finished(program, regions, [picked], stores);
}

/**
 * Adds a region at every velocity over the unplayed keys around key, up to
 * the regions on either side. In a drum set the new region holds key alone.
 *
 * The new region copies its settings from template. Its root key moves to the
 * middle of its keys when template's root key lies outside them. Picks the
 * new region.
 */
export function addRegion(
  program: BankProgram,
  key: number,
  template: BankRegion,
  stores: BankStores,
  platform?: string,
): RegionEdit {
  if (!inSpan([0, KEYS - 1], key)) {
    return { error: keyRange(KEYS - 1) };
  }

  if (program.regions.some(region => inSpan(region.keys, key))) {
    return { error: regionOccupied(noteName(key)) };
  }

  let low = 0;
  let high = KEYS - 1;
  for (const { keys } of program.regions) {
    if (keys[1] < key) {
      low = Math.max(low, keys[1] + 1);
    }
    if (keys[0] > key) {
      high = Math.min(high, keys[0] - 1);
    }
  }
  if (programKind(program).label === "Drum set") {
    low = high = key;
  }
  const rootKey = inSpan([low, high], template.rootKey) ? template.rootKey : Math.floor((low + high) / 2);
  const added = copy(template, { keys: [low, high], velocities: [0, MAX_VELOCITY], rootKey });
  return finished(program, [...program.regions, added], [added], stores, platform);
}

/**
 * Removes the regions at indexes. The rest keep their ranges. Picks the region
 * that followed the first removed one, or the last region when none did.
 */
export function removeRegions(program: BankProgram, indexes: Iterable<number>): RegionEdit {
  const removed = new Set([...indexes].filter(index => program.regions[index]));
  if (!removed.size) {
    return { error: "No regions to remove." };
  }

  if (removed.size === program.regions.length) {
    return { error: DELETE_PROGRAM_REGIONS };
  }

  const regions = program.regions.filter((_, index) => !removed.has(index));
  const next = regions[Math.min(Math.min(...removed), regions.length - 1)]!;
  return finished(program, regions, [next]);
}

/**
 * Makes the regions at indexes play wave, an index into BankDetails.waves.
 * Picks those regions.
 */
export function setWave(program: BankProgram, indexes: Iterable<number>, wave: number): RegionsEdited {
  const changed = new Set([...indexes].filter(index => program.regions[index]));
  const regions = program.regions.map((region, index) =>
    changed.has(index) && region.wave !== wave ? copy(region, { wave }) : region,
  );
  return { regions, picked: [...changed].sort((a, b) => a - b) };
}
