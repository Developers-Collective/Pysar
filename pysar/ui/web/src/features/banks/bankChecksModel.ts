import type { BankProgram, BankWave } from "../../../shared/banks";

/** Gaps, overlaps and missing waves found in a program's regions. */
export interface RegionChecks {
  gaps: [number, number][];

  /** Indices of regions overlapping another in both key and velocity. */
  overlapping: number[];

  /** Indices of regions with missing or unreadable waves. */
  missingWave: number[];
}

/** Check a program's regions against each other and the bank's waves. */
export function regionChecks(program: BankProgram, waves: ReadonlyMap<number, BankWave>): RegionChecks {
  return {
    gaps: keyGaps(program),
    overlapping: overlapping(program),
    missingWave: program.regions.flatMap((region, index) => {
      const wave = waves.get(region.wave);
      return !wave || wave.error ? [index] : [];
    }),
  };
}

/** Return whether the checks found no problems. */
export const allFine = (checks: RegionChecks): boolean =>
  !checks.gaps.length && !checks.overlapping.length && !checks.missingWave.length;

function keyGaps(program: BankProgram): [number, number][] {
  if (!program.regions.length) {
    return [];
  }

  const played = new Set(program.regions.flatMap(region => keysOf(region.keys)));
  const low = Math.min(...program.regions.map(region => region.keys[0]));
  const high = Math.max(...program.regions.map(region => region.keys[1]));
  const gaps: [number, number][] = [];
  for (let key = low; key <= high; key++) {
    if (played.has(key)) {
      continue;
    }

    const last = gaps[gaps.length - 1];
    if (last && last[1] === key - 1) {
      last[1] = key;
    } else {
      gaps.push([key, key]);
    }
  }
  return gaps;
}

function overlapping(program: BankProgram): number[] {
  const found = new Set<number>();
  program.regions.forEach((one, first) => {
    program.regions.forEach((other, second) => {
      if (second > first && meets(one.keys, other.keys) && meets(one.velocities, other.velocities)) {
        found.add(first);
        found.add(second);
      }
    });
  });
  return [...found].sort((a, b) => a - b);
}

const meets = (one: [number, number], other: [number, number]) => one[0] <= other[1] && other[0] <= one[1];

const keysOf = ([low, high]: [number, number]) => Array.from({ length: high - low + 1 }, (_, index) => low + index);
