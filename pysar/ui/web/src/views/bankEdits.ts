// Edits to a program's region layout for the Banks view (BanksView.tsx).
//
// Each edit takes a program and returns the program's new regions with the indexes to pick
// afterwards, or an error for the page when the edit can't work. Regions come out sorted by key
// range, then velocity range. The host checks the regions again (desktop.setBankProgram).
// regionsProblem() holds the platform rules.
import type { BankProgram, BankRegion, BankStores } from "../../shared/banks";
import { KEYS, MAX_VELOCITY, keyRegions, noteName, programKind } from "./banksModel";

/** A program's new regions and the indexes in them to pick */
export interface RegionsEdited { regions: BankRegion[]; picked: number[] }
export type RegionEdit = RegionsEdited | { error: string };
export type Edge = "low" | "high";

/** Key ranges a DS key split stores. Gaps before and between its regions take one each. */
export const DS_KEY_SPLIT_RANGES = 8;

const MISSING = { error: "Region no longer available. Select another region." };
const NO_VELOCITIES = "DS banks can't split regions by velocity.";

type Span = [number, number];
const sameKeys = (a: BankRegion, b: BankRegion) => a.keys[0] === b.keys[0] && a.keys[1] === b.keys[1];
const inSpan = (span: readonly [number, number], value: number) => value >= span[0] && value <= span[1];
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, Math.round(value)));
const byRange = (a: BankRegion, b: BankRegion) =>
  a.keys[0] - b.keys[0] || a.keys[1] - b.keys[1] || a.velocities[0] - b.velocities[0] || a.velocities[1] - b.velocities[1];
const copy = (region: BankRegion, changes: Partial<BankRegion>): BankRegion => ({ ...region, envelope: { ...region.envelope }, ...changes });

/** Key ranges a DS key split needs for regions, counting the gaps a null instrument fills */
export function dsKeyRanges(regions: readonly BankRegion[]): number {
  let ranges = 0;
  let next = 0;
  for (const { keys } of keyRegions({ number: 0, kind: null, regions: [...regions].sort(byRange) })) {
    if (keys[0] > next) ranges++;
    ranges++;
    next = keys[1] + 1;
  }
  return ranges;
}

/** Why a platform can't store regions for program, or null if it can.

    Without stores or platform their rules aren't checked. platform is BankDetails.platform. */
export function regionsProblem(program: BankProgram, regions: readonly BankRegion[], stores?: BankStores, platform?: string): string | null {
  if (stores && !stores.velocities && regions.some(region => region.velocities[0] > 0 || region.velocities[1] < MAX_VELOCITY)) {
    return NO_VELOCITIES;
  }
  // A DS drum set stores one instrument per key, so only key splits have the limit
  if (platform === "DS" && program.kind !== "drum set" && dsKeyRanges(regions) > DS_KEY_SPLIT_RANGES) {
    return `A DS key split holds at most ${DS_KEY_SPLIT_RANGES} key ranges, gaps included.`;
  }
  return null;
}

function finished(program: BankProgram, regions: BankRegion[], picked: readonly BankRegion[], stores?: BankStores, platform?: string): RegionEdit {
  const sorted = [...regions].sort(byRange);
  const problem = regionsProblem(program, sorted, stores, platform);
  if (problem) return { error: problem };
  return { regions: sorted, picked: picked.map(region => sorted.indexOf(region)).filter(index => index >= 0).sort((a, b) => a - b) };
}

/** Index of the region a key plays at the lowest velocity, or -1 */
export function regionAtKey(program: BankProgram, key: number): number {
  return program.regions.findIndex(region => inSpan(region.keys, key));
}

/** Index into keyRegions(program) of the key range holding region index, or -1 */
export function keyRegionOf(program: BankProgram, index: number): number {
  if (!program.regions[index]) return -1;
  let place = 0;
  for (let each = 1; each <= index; each++) if (!sameKeys(program.regions[each]!, program.regions[each - 1]!)) place++;
  return place;
}

/** Splits the key range holding region index so key starts a new one. Every velocity region
    there splits alike. Picks both halves of region index. */
export function splitAtKey(program: BankProgram, index: number, key: number, platform?: string): RegionEdit {
  const region = program.regions[index];
  if (!region) return MISSING;
  const [low, high] = region.keys;
  if (low === high) return { error: "A region of one key can't be split." };
  if (!inSpan(region.keys, key)) return { error: "Choose a key within the region." };
  if (key === low) return { error: "Choose a key after the region's first key." };
  const picked: BankRegion[] = [];
  const regions = program.regions.flatMap(each => {
    if (!sameKeys(each, region)) return [each];
    const halves = [copy(each, { keys: [low, key - 1] }), copy(each, { keys: [key, high] })];
    if (each === region) picked.push(...halves);
    return halves;
  });
  return finished(program, regions, picked, undefined, platform);
}

/** Splits region index so velocity starts its upper half. Picks both halves. */
export function splitAtVelocity(program: BankProgram, index: number, velocity: number, stores: BankStores): RegionEdit {
  const region = program.regions[index];
  if (!region) return MISSING;
  if (!stores.velocities) return { error: NO_VELOCITIES };
  const [low, high] = region.velocities;
  if (low === high) return { error: "A region of one velocity can't be split." };
  if (!inSpan(region.velocities, velocity)) return { error: "Choose a velocity within the region." };
  if (velocity === low) return { error: "Choose a velocity above the region's minimum." };
  const halves = [copy(region, { velocities: [low, velocity - 1] }), copy(region, { velocities: [velocity, high] })];
  return finished(program, program.regions.flatMap(each => each === region ? halves : [each]), halves, stores);
}

/** New spans for a span moved at edge to value, and for the neighbours it runs into.

    Neighbours shrink but keep at least their far value. The span keeps at least one value. */
function moveEdge(span: Span, before: Span | undefined, after: Span | undefined, edge: Edge, value: number, last: number) {
  if (edge === "low") {
    const low = clamp(value, before ? before[0] + 1 : 0, span[1]);
    return { span: [low, span[1]] as Span, before: before && before[1] >= low ? [before[0], low - 1] as Span : before, after };
  }
  const high = clamp(value, span[0], after ? after[1] - 1 : last);
  return { span: [span[0], high] as Span, before, after: after && after[0] <= high ? [high + 1, after[1]] as Span : after };
}

/** Moves an edge of key range keyRegion (an index into keyRegions(program)) to key. The
    neighbour it runs into shrinks. Keys past where either would be empty are clamped. Picks the
    key range's regions. */
export function moveKeyEdge(program: BankProgram, keyRegion: number, edge: Edge, key: number, platform?: string): RegionEdit {
  const ranges = keyRegions(program);
  const target = ranges[keyRegion];
  if (!target) return MISSING;
  const before = ranges[keyRegion - 1]?.keys;
  const after = ranges[keyRegion + 1]?.keys;
  const moved = moveEdge(target.keys, before, after, edge, key, KEYS - 1);
  const changes = new Map<string, Span>([[String(target.keys), moved.span]]);
  if (before && moved.before) changes.set(String(before), moved.before);
  if (after && moved.after) changes.set(String(after), moved.after);
  const picked: BankRegion[] = [];
  const regions = program.regions.map(region => {
    const keys = changes.get(String(region.keys));
    const changed = keys && (keys[0] !== region.keys[0] || keys[1] !== region.keys[1]) ? copy(region, { keys }) : region;
    if (target.regions.includes(region)) picked.push(changed);
    return changed;
  });
  return finished(program, regions, picked, undefined, platform);
}

/** Moves an edge of region index's velocity range to velocity. The velocity region of the same
    key range it runs into shrinks. Velocities past where either would be empty are clamped.
    Picks the region. */
export function moveVelocityEdge(program: BankProgram, index: number, edge: Edge, velocity: number, stores?: BankStores): RegionEdit {
  const region = program.regions[index];
  if (!region) return MISSING;
  const siblings = program.regions.filter(each => sameKeys(each, region)).sort(byRange);
  const place = siblings.indexOf(region);
  const before = siblings[place - 1];
  const after = siblings[place + 1];
  const moved = moveEdge(region.velocities, before?.velocities, after?.velocities, edge, velocity, MAX_VELOCITY);
  const changes = new Map<BankRegion, Span>([[region, moved.span]]);
  if (before && moved.before) changes.set(before, moved.before);
  if (after && moved.after) changes.set(after, moved.after);
  let picked = region;
  const regions = program.regions.map(each => {
    const velocities = changes.get(each);
    if (!velocities || (velocities[0] === each.velocities[0] && velocities[1] === each.velocities[1])) return each;
    const changed = copy(each, { velocities });
    if (each === region) picked = changed;
    return changed;
  });
  return finished(program, regions, [picked], stores);
}

/** Adds a region over the run of unplayed keys around key, at every velocity. A drum set gets
    a region of key alone. Settings come from template. The root key moves to the new keys'
    middle if template's is outside them. Picks the new region. */
export function addRegion(program: BankProgram, key: number, template: BankRegion, stores: BankStores, platform?: string): RegionEdit {
  if (!inSpan([0, KEYS - 1], key)) return { error: `Keys run from 0 to ${KEYS - 1}.` };
  if (program.regions.some(region => inSpan(region.keys, key))) return { error: `${noteName(key)} already has a region.` };
  let low = 0;
  let high = KEYS - 1;
  for (const { keys } of program.regions) {
    if (keys[1] < key) low = Math.max(low, keys[1] + 1);
    if (keys[0] > key) high = Math.min(high, keys[0] - 1);
  }
  if (programKind(program).label === "Drum set") low = high = key;
  const rootKey = inSpan([low, high], template.rootKey) ? template.rootKey : Math.floor((low + high) / 2);
  const added = copy(template, { keys: [low, high], velocities: [0, MAX_VELOCITY], rootKey });
  return finished(program, [...program.regions, added], [added], stores, platform);
}

/** Removes the regions at indexes. The rest keep their ranges. Picks the region after the
    first removed one, or the last. */
export function removeRegions(program: BankProgram, indexes: Iterable<number>): RegionEdit {
  const removed = new Set([...indexes].filter(index => program.regions[index]));
  if (!removed.size) return { error: "No regions to remove." };
  if (removed.size === program.regions.length) return { error: "Delete the program to remove all its regions." };
  const regions = program.regions.filter((_, index) => !removed.has(index));
  const next = regions[Math.min(Math.min(...removed), regions.length - 1)]!;
  return finished(program, regions, [next]);
}

/** The regions at indexes play wave (an index into BankDetails.waves). Picks them. */
export function setWave(program: BankProgram, indexes: Iterable<number>, wave: number): RegionsEdited {
  const changed = new Set([...indexes].filter(index => program.regions[index]));
  const regions = program.regions.map((region, index) => changed.has(index) && region.wave !== wave ? copy(region, { wave }) : region);
  return { regions, picked: [...changed].sort((a, b) => a - b) };
}

/** value moved to the nearest of targets within tolerance, else value as it is */
export function snapTo(value: number, targets: readonly number[], tolerance: number): number {
  let best = value;
  let gap = Infinity;
  for (const target of targets) {
    const off = Math.abs(target - value);
    if (off <= tolerance && off < gap) { best = target; gap = off; }
  }
  return best;
}

/** Keys an edge of key range keyRegion snaps to: where it touches the key range beside it */
export function keyEdgeSnaps(program: BankProgram, keyRegion: number, edge: Edge): number[] {
  const ranges = keyRegions(program);
  const own = ranges[keyRegion];
  if (!own) return [];
  const beside = ranges[keyRegion + (edge === "high" ? 1 : -1)];
  const targets = [edge === "high" ? own.keys[1] : own.keys[0]];
  if (beside) targets.push(edge === "high" ? beside.keys[0] - 1 : beside.keys[1] + 1);
  else targets.push(edge === "high" ? KEYS - 1 : 0);
  return targets;
}

/** Velocities an edge of region index snaps to: where it touches its neighbour and where other
    key ranges split. Splits then line up across the keys. */
export function velocityEdgeSnaps(program: BankProgram, index: number, edge: Edge): number[] {
  const region = program.regions[index];
  if (!region) return [];
  const targets = new Set<number>([edge === "high" ? MAX_VELOCITY : 0, edge === "high" ? region.velocities[1] : region.velocities[0]]);
  for (const other of program.regions) {
    if (other === region) continue;
    // A high edge at v lines up with a low edge at v + 1
    targets.add(edge === "high" ? other.velocities[1] : other.velocities[0]);
    targets.add(edge === "high" ? other.velocities[0] - 1 : other.velocities[1] + 1);
  }
  return [...targets].filter(value => value >= 0 && value <= MAX_VELOCITY);
}
