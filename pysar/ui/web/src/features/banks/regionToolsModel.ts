// The buttons of the Banks view's Regions bar: Add region, Split and Delete.
// They act on the picked regions, so a region can be added, split or deleted
// without a right-click or a double click on the key map.

import type { BankDetails, BankProgram } from "../../../shared/banks";
import { currentPlatform, keysText, type Platform } from "../../core/commands/commandTable";
import { addRegion, type RegionEdit, removeRegions, splitAtKey } from "./bankEdits";
import { nearestRegion } from "./bankMapModel";
import { KEYS, keySpan, noteName, programKind } from "./banksModel";
import {
  addRegionHint,
  DELETE_PROGRAM_REGIONS,
  deleteRegionsLabel,
  NO_FREE_KEY,
  NO_REGION_PICKED,
  REGION_UNAVAILABLE,
  SEVERAL_REGIONS_PICKED,
  SINGLE_KEY_SPLIT,
  splitRegionHint,
} from "./banksWords";

type Keys = [number, number];

export type RegionToolId = "add" | "split" | "remove";

/** One button of the Regions bar and how it stands right now. */
export interface RegionTool {
  id: RegionToolId;

  /**
   * The button's tooltip, like "Add a region on E4". While the button can't
   * run, the tooltip says why.
   */
  hint: string;

  /** The edit's name in the Undo history, like "Add a region". */
  action: string;

  /**
   * Work out the program's regions after the edit. Not set while the button
   * can't run.
   */
  change?(): RegionEdit;
}

/**
 * Where Add region puts the new region.
 *
 * free is a key that no region plays. The new region takes the free keys
 * around it. When every key is taken, the region at index split gives its
 * keys from the key at upwards to the new region. root is the new region's
 * root key then. Without it the root key stays, or moves to the middle of
 * the new keys when it lies outside them.
 */
export type AddPlace = { free: number } | { split: number; at: number; root?: number };

// How far apart a lone region and the next one stand: an octave. The shared
// routines of a game's sound effects pick a wave by transposing one note in
// octaves, like C4, C5 and C6.
const OCTAVE = 12;

/**
 * The runs of keys that no region of program plays, as inclusive [low, high]
 * from the lowest keys up. A program without regions has no such runs,
 * because a new region copies its settings from another one.
 */
export function freeKeys(program: BankProgram): Keys[] {
  if (!program.regions.length) {
    return [];
  }

  const taken = [...program.regions].sort((one, other) => one.keys[0] - other.keys[0]);
  const free: Keys[] = [];
  let next = 0;
  for (const { keys } of taken) {
    if (keys[0] > next) {
      free.push([next, keys[0] - 1]);
    }

    next = Math.max(next, keys[1] + 1);
  }

  if (next < KEYS) {
    free.push([next, KEYS - 1]);
  }

  return free;
}

/**
 * The key of a run of free keys that touches a region. A drum set's new
 * region holds that key alone, so the region lands beside the others.
 */
export const touchingKey = ([low, high]: Readonly<Keys>): number => (low === 0 ? high : low);

const width = ([low, high]: Readonly<Keys>): number => high - low + 1;

/** The middle key of a key range, where Split divides it. */
const middle = ([low, high]: Readonly<Keys>): number => Math.round((low + high + 1) / 2);

/**
 * Where the next region goes in a program whose regions stand in even
 * steps, one above the other. null for a program that isn't built that way,
 * or whose top region has no room for another step.
 *
 * A game plays such a program by transposing one note in steps. Each step
 * lands on the next region's root key. Programs of three voice clips have
 * their root keys on C4, C5 and C6, for example.
 *
 * The next region continues the steps. It takes the top region's keys from
 * one step above that region's first key, and its root key is one step above
 * the top region's. A lone region counts as the first step of octaves.
 */
export function nextStep(program: BankProgram): { split: number; at: number; root: number } | null {
  const up = [...program.regions].sort((one, other) => one.keys[0] - other.keys[0]);
  const top = up.at(-1);

  // Regions that share keys are velocity layers. Those follow no steps.
  if (!top || up.some((region, index) => index > 0 && region.keys[0] <= up[index - 1]!.keys[1])) {
    return null;
  }

  const step = up.length > 1 ? top.rootKey - up.at(-2)!.rootKey : OCTAVE;
  const even = up.every((region, index) => {
    if (index === 0) {
      return true;
    }

    const before = up[index - 1]!;
    const rooted = region.rootKey - before.rootKey === step;

    // The first region starts at the lowest key, whatever the steps are.
    return rooted && (index === 1 || region.keys[0] - before.keys[0] === step);
  });
  if (!even || step <= 0) {
    return null;
  }

  // A lone region is divided halfway to its next root key.
  const at = up.length > 1 ? top.keys[0] + step : top.rootKey + step / 2;
  const root = top.rootKey + step;
  if (at <= top.keys[0] || root < at || root > top.keys[1]) {
    return null;
  }

  return { split: program.regions.indexOf(top), at, root };
}

/**
 * Where Add region puts a new region, or null when the program has no room.
 *
 * The region goes on the free keys above the first picked region, or below
 * it when none are free above. Without a pick the program's last region
 * stands in.
 *
 * When every key is taken, a program whose regions stand in even steps gets
 * the next step above its top region (nextStep()), whatever is picked. Any
 * other program has the picked region split in half.
 */
export function addPlace(program: BankProgram, picked: readonly number[]): AddPlace | null {
  const from = program.regions[picked[0] ?? -1] ?? program.regions.at(-1);
  if (!from) {
    return null;
  }

  const free = freeKeys(program);
  const above = free.find(keys => keys[0] > from.keys[1]);
  const below = free.filter(keys => keys[1] < from.keys[0]).at(-1);
  if (above ?? below) {
    return { free: touchingKey((above ?? below)!) };
  }

  const stepped = nextStep(program);
  if (stepped) {
    return stepped;
  }

  // A region of one key can't be split. The widest region gives way then.
  const widest = [...program.regions].sort((one, other) => width(other.keys) - width(one.keys))[0]!;
  const given = width(from.keys) > 1 ? from : widest;

  return width(given.keys) > 1 ? { split: program.regions.indexOf(given), at: middle(given.keys) } : null;
}

/** The keys that a region added at place plays. */
export function addedKeys(program: BankProgram, place: AddPlace): Keys {
  if ("split" in place) {
    return [place.at, program.regions[place.split]!.keys[1]];
  }

  if (programKind(program).label === "Drum set") {
    return [place.free, place.free];
  }

  return freeKeys(program).find(keys => keys[0] <= place.free && keys[1] >= place.free) ?? [place.free, place.free];
}

function added(details: BankDetails, program: BankProgram, place: AddPlace): RegionEdit {
  if ("free" in place) {
    const template = nearestRegion(program, place.free);
    if (!template) {
      return { error: REGION_UNAVAILABLE };
    }

    // A JAudio program has stores of its own.
    const stores = program.stores ?? details.stores;

    return addRegion(program, place.free, template, stores, details.platform);
  }

  const result = splitAtKey(program, place.split, place.at, details.platform);
  if ("error" in result) {
    return result;
  }

  // Both halves come back picked. The upper one is the new region. Like a
  // region on free keys, it gets a root key among its own keys, so the wave
  // it's given plays at its recorded speed there.
  const high = program.regions[place.split]!.keys[1];
  const regions = result.regions.map(region => {
    const upper = region.keys[0] === place.at && region.keys[1] === high;
    const rooted = region.rootKey >= place.at && region.rootKey <= high;
    if (!upper || (place.root === undefined && rooted)) {
      return region;
    }

    return { ...region, rootKey: place.root ?? Math.floor((place.at + high) / 2) };
  });

  return { regions, picked: result.picked.slice(-1) };
}

/**
 * The Regions bar's buttons for the picked regions of program: Add region,
 * Split and Delete. A program without regions gets none.
 *
 * Add region works with any pick. Split takes exactly one picked region and
 * divides its keys in half. Delete takes all the picked regions.
 */
export function regionTools(
  details: BankDetails,
  program: BankProgram,
  picked: readonly number[],
  platform: Platform = currentPlatform(),
): RegionTool[] {
  if (!program.regions.length) {
    return [];
  }

  return [
    addTool(details, program, picked),
    splitTool(details, program, picked),
    removeTool(program, picked, platform),
  ];
}

function addTool(details: BankDetails, program: BankProgram, picked: readonly number[]): RegionTool {
  const place = addPlace(program, picked);
  const action = "Add a region";
  if (!place) {
    return { id: "add", hint: NO_FREE_KEY, action };
  }

  return {
    id: "add",
    hint: addRegionHint(keySpan(addedKeys(program, place))),
    action,
    change: () => added(details, program, place),
  };
}

function splitTool(details: BankDetails, program: BankProgram, picked: readonly number[]): RegionTool {
  const action = "Split a region";
  const region = picked.length === 1 ? program.regions[picked[0]!] : undefined;
  if (!region) {
    return { id: "split", hint: picked.length > 1 ? SEVERAL_REGIONS_PICKED : NO_REGION_PICKED, action };
  }

  if (width(region.keys) === 1) {
    return { id: "split", hint: SINGLE_KEY_SPLIT, action };
  }

  const at = middle(region.keys);

  return {
    id: "split",
    hint: splitRegionHint(keySpan(region.keys), noteName(at)),
    action,
    change: () => splitAtKey(program, picked[0]!, at, details.platform),
  };
}

function removeTool(program: BankProgram, picked: readonly number[], platform: Platform): RegionTool {
  const removed = picked.filter(index => program.regions[index]);
  const action = removed.length > 1 ? "Delete regions" : "Delete a region";
  if (!removed.length) {
    return { id: "remove", hint: NO_REGION_PICKED, action };
  }

  if (removed.length === program.regions.length) {
    return { id: "remove", hint: DELETE_PROGRAM_REGIONS, action };
  }

  return {
    id: "remove",
    hint: `${deleteRegionsLabel(removed.length)} (${keysText("Del", platform)})`,
    action,
    change: () => removeRegions(program, removed),
  };
}
