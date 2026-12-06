import type { BankProgram } from "../../../shared/banks";
import type { Edge } from "./bankEdits";
import { KEYS, keyRegions, MAX_VELOCITY } from "./banksModel";

/**
 * The nearest of targets that lies within tolerance of value, or value itself
 * when no target is that close.
 */
export function snapTo(value: number, targets: readonly number[], tolerance: number): number {
  let best = value;
  let gap = Infinity;
  for (const target of targets) {
    const off = Math.abs(target - value);
    if (off <= tolerance && off < gap) {
      best = target;
      gap = off;
    }
  }
  return best;
}

/**
 * The keys that an edge of a key range snaps to while it's dragged. keyRegion
 * is the key range's index in keyRegions(program).
 *
 * The edge snaps back to where it was and to where it would touch the key
 * range beside it. Without a key range on that side the edge snaps to the end
 * of the keyboard.
 */
export function keyEdgeSnaps(program: BankProgram, keyRegion: number, edge: Edge): number[] {
  const ranges = keyRegions(program);
  const own = ranges[keyRegion];
  if (!own) {
    return [];
  }

  const beside = ranges[keyRegion + (edge === "high" ? 1 : -1)];
  const targets = [edge === "high" ? own.keys[1] : own.keys[0]];
  if (beside) {
    targets.push(edge === "high" ? beside.keys[0] - 1 : beside.keys[1] + 1);
  } else {
    targets.push(edge === "high" ? KEYS - 1 : 0);
  }
  return targets;
}

/**
 * The velocities that an edge of a region snaps to while it's dragged. index
 * is the region's index in program.regions.
 *
 * The edge snaps back to where it was and to the end of the velocity range.
 * It also snaps to where it would touch another region and to the same edge of
 * every other region. Velocity splits then line up across the keys.
 */
export function velocityEdgeSnaps(program: BankProgram, index: number, edge: Edge): number[] {
  const region = program.regions[index];
  if (!region) {
    return [];
  }

  const targets = new Set<number>([
    edge === "high" ? MAX_VELOCITY : 0,
    edge === "high" ? region.velocities[1] : region.velocities[0],
  ]);
  for (const other of program.regions) {
    if (other === region) {
      continue;
    }

    // A high edge at v lines up with a low edge at v + 1.
    targets.add(edge === "high" ? other.velocities[1] : other.velocities[0]);
    targets.add(edge === "high" ? other.velocities[0] - 1 : other.velocities[1] + 1);
  }
  return [...targets].filter(value => value >= 0 && value <= MAX_VELOCITY);
}
