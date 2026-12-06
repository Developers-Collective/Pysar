// Sequence-play counts per bank program and region, plus display labels for
// PianoStrip, BankMap and the Program tab in Details.

import type { BankKeyUse, BankProgram, BankProgramUse, BankUsage, BankWave } from "../../../shared/banks";
import { count } from "../../core/wording/words";
import { waveLabel } from "./bankRegionWords";
import { keyRegionMap, keyRegions, noteName, regionAt } from "./banksModel";
import { NEVER_PLAYED, otherBankUsers, VELOCITY_UNUSED } from "./banksWords";

export const programUse = (usage: BankUsage, program: number): BankProgramUse | undefined =>
  usage.programs[String(program)];

/** Lowest and highest key played by a program's sequences, or null for none. */
export function playedSpan(use: BankProgramUse | undefined): [number, number] | null {
  if (!use?.keys.length) {
    return null;
  }

  const keys = use.keys.map(each => each.key);

  return [Math.min(...keys), Math.max(...keys)];
}

/** Sequence usage counts for a program's keys and regions. */
export interface ProgramUsage {
  /** The use of each played key. Keys that are never played are left out. */
  keys: ReadonlyMap<number, BankKeyUse>;

  /** Names of the sounds whose sequences play the program. */
  sounds: readonly string[];

  /**
   * How many notes play each region, by region index. A played key counts for
   * every region of its key range whose velocities overlap the key's.
   */
  regionNotes: readonly number[];

  /** Played key counts by region index, using the same overlap rule. */
  regionKeys: readonly number[];

  /** Highest note count among the program's keys. */
  most: number;

  /**
   * False when the sequences may play more keys than keys holds. That happens
   * when a sequence couldn't be read, or when its code leaves a program or a
   * key unknown. No region counts as unused then.
   */
  complete: boolean;

  /**
   * Sounds that may play the bank too. Their sequences choose a bank that
   * only the game knows (BankUsage.uncertain).
   */
  uncertain: readonly string[];
}

/**
 * How the bank's sequences play program, counted per key and per region.
 * Null while usage hasn't loaded or when there is no program.
 */
export function programUsage(usage: BankUsage | null | undefined, program: BankProgram | null): ProgramUsage | null {
  if (!usage || !program) {
    return null;
  }

  const use = usage.programs[String(program.number)];
  const keys = new Map((use?.keys ?? []).filter(each => each.notes > 0).map(each => [each.key, each]));
  const regionNotes = program.regions.map(() => 0);
  const regionKeys = program.regions.map(() => 0);
  const ranges = keyRegions(program);
  for (const each of keys.values()) {
    // Only the first key range that holds the key counts. The game and
    // regionAt look it up the same way.
    const range = ranges.find(region => each.key >= region.keys[0] && each.key <= region.keys[1]);
    for (const region of range?.regions ?? []) {
      if (region.velocities[0] > each.velocities[1] || region.velocities[1] < each.velocities[0]) {
        continue;
      }

      const index = program.regions.indexOf(region);
      regionNotes[index]! += each.notes;
      regionKeys[index]!++;
    }
  }
  const most = Math.max(0, ...[...keys.values()].map(each => each.notes));
  return {
    keys,
    sounds: use?.sounds ?? [],
    regionNotes,
    regionKeys,
    most,
    complete: usage.complete && use?.complete !== false,
    uncertain: usage.uncertain ?? [],
  };
}

/** How the bank's sequences play one program, for the program's Details. */
export interface ProgramPlays {
  /** Names of the sounds whose sequences play the program. */
  sounds: readonly string[];

  /** The lowest and highest key played, or null when none is. */
  span: [number, number] | null;

  /** How many different keys are played. */
  keys: number;
  notes: number;

  /** False when the sequences may play more than the counts hold. */
  complete: boolean;

  /**
   * The sounds that may play the bank too, as a note like "SEQ_A may also
   * play the bank.". null when there are none or the usage is incomplete.
   */
  uncertain: string | null;
}

/** Sum up how the bank's sequences play program. */
export function programPlays(usage: BankUsage, program: BankProgram): ProgramPlays {
  const use = programUse(usage, program.number);
  const complete = programUsage(usage, program)?.complete ?? usage.complete;

  return {
    sounds: use?.sounds ?? [],
    span: playedSpan(use),
    keys: use?.keys.length ?? 0,
    notes: use?.keys.reduce((sum, each) => sum + each.notes, 0) ?? 0,
    complete,
    uncertain: complete ? uncertainText(usage.uncertain ?? []) : null,
  };
}

/**
 * Whether the bank's sequences never play region index. Never true for
 * incomplete usage.
 */
export const regionUnused = (usage: ProgramUsage | null, index: number) =>
  Boolean(usage?.complete && usage.regionNotes[index] === 0);

/**
 * Whether the bank's sequences never play program. Never true for incomplete
 * usage.
 */
export function programUnused(usage: BankUsage | null | undefined, program: BankProgram): boolean {
  if (!usage?.complete) {
    return false;
  }

  return !usage.programs[String(program.number)]?.keys.some(each => each.notes > 0);
}

/**
 * How strongly to tint a key that was played notes times. A key that was
 * never played gets 0. The most played key gets 1, and any played key gets
 * at least 0.3.
 */
export function usageLevel(notes: number, most: number): number {
  if (notes <= 0 || most <= 0) {
    return 0;
  }

  return Math.round((0.3 + (0.7 * Math.log1p(notes)) / Math.log1p(most)) * 100) / 100;
}

/** Format sound names, like "SEQ_A, SEQ_B and 3 more". */
export function soundsText(sounds: readonly string[]): string {
  if (sounds.length <= 2) {
    return sounds.join(" and ");
  }

  return `${sounds.slice(0, 2).join(", ")} and ${sounds.length - 2} more`;
}

/** Format uncertain bank users, or return null when there are none. */
export const uncertainText = (sounds: readonly string[]) => (sounds.length ? otherBankUsers(soundsText(sounds)) : null);

/**
 * Like "Played 34 times by SEQ_X" or "Played once". Pass the sounds that play
 * the program. The text names a sound only when there is exactly one.
 */
export function playedText(notes: number, sounds: readonly string[] = []): string {
  const times = notes === 1 ? "once" : `${count(notes)} times`;
  return `Played ${times}${sounds.length === 1 ? ` by ${sounds[0]}` : ""}`;
}

/**
 * What plays a key at a velocity, one fact per line for a tooltip. The first
 * line is the key's name, like "C4". The next names its wave or says that
 * nothing plays. The play count follows only when usage is given.
 */
export function keyText(
  program: BankProgram | null,
  key: number,
  velocity: number,
  waves: ReadonlyMap<number, BankWave>,
  usage: ProgramUsage | null,
): string {
  const region = regionAt(program, key, velocity);
  const parts = [noteName(key)];
  if (region) {
    parts.push(waveLabel(waves.get(region.wave), region.wave));
  } else {
    parts.push(program && keyRegionMap(program)[key]! >= 0 ? VELOCITY_UNUSED : "Nothing plays");
  }
  const use = usage?.keys.get(key);
  if (use) {
    parts.push(playedText(use.notes, usage!.sounds));
  } else if (usage?.complete && region) {
    parts.push(NEVER_PLAYED);
  }
  return parts.join("\n");
}
