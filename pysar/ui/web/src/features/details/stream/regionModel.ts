// What the region timeline and list in Details show and how dragging a boundary
// snaps. Regions are numbered from 0 like the game numbers them. Samples count
// per channel and a region's end is exclusive. Switch games also find regions
// by name.

import { formatPlaybackTime as time } from "../../player/playerTime";
import { REGION_NAME_ZERO, regionNameLength, regionRange } from "./regionWords";

/** One named interval of a stream that the game can jump to. */
export interface Region {
  start: number;
  end: number;
  name?: string;
}

/** Maximum region name length in bytes, excluding its terminating zero. */
export const REGION_NAME_BYTES = 63;

/**
 * A region's band on the timeline. left and width are fractions of the
 * timeline's width.
 */
export interface Band {
  index: number;
  region: Region;
  left: number;
  width: number;
  odd: boolean;
}

/**
 * Pixels within which a dragged boundary snaps to the playhead or another
 * region's edge.
 */
export const SNAP_PIXELS = 6;

export function bands(regions: readonly Region[], samples: number): Band[] {
  if (!(samples > 0)) {
    return [];
  }

  return regions.map((region, index) => ({
    index,
    region,
    left: region.start / samples,
    width: Math.max(0, region.end - region.start) / samples,
    odd: index % 2 === 1,
  }));
}

/** Return the index of the region containing sample, or -1 if none does. */
export function regionAt(regions: readonly Region[], sample: number): number {
  return regions.findIndex(region => region.start <= sample && sample < region.end);
}

/**
 * Whether regions index and index + 1 touch. Two regions touch when at most
 * gap samples lie between them. Their shared boundary then moves as one.
 */
export function touching(regions: readonly Region[], index: number, gap: number): boolean {
  const region = regions[index];
  const next = regions[index + 1];
  return region !== undefined && next !== undefined && next.start - region.end <= gap;
}

/**
 * The lowest and highest sample that a dragged edge of region index can move
 * to.
 *
 * The edge stays at least a sample away from the region's other edge. It
 * stops at the near edge of the neighbor. A touching neighbor moves along
 * with the edge instead. The edge then stops short of the neighbor's far edge.
 */
export function boundaryLimits(
  regions: readonly Region[],
  index: number,
  edge: "start" | "end",
  samples: number,
  gap: number,
): { min: number; max: number } {
  const region = regions[index]!;
  if (edge === "start") {
    const before = regions[index - 1];
    const min = !before ? 0 : touching(regions, index - 1, gap) ? before.start + 1 + gap : before.end;
    return { min, max: region.end - 1 };
  }
  const after = regions[index + 1];
  const max = !after ? samples : touching(regions, index, gap) ? after.end - 1 - gap : after.start;
  return { min: region.start + 1, max };
}

/**
 * Snap a dragged position to the nearest target that lies within tolerance
 * samples of it. Then clamp the position into limits.
 *
 * snapped in the result is true only when the position ends up on a target.
 */
export function snapped(
  sample: number,
  targets: readonly number[],
  tolerance: number,
  limits: { min: number; max: number },
): {
  sample: number;
  snapped: boolean;
} {
  let best: number | null = null;
  for (const target of targets) {
    if (
      Math.abs(target - sample) <= tolerance &&
      (best === null || Math.abs(target - sample) < Math.abs(best - sample))
    ) {
      best = target;
    }
  }
  const chosen = best ?? Math.round(sample);
  const inside = Math.min(limits.max, Math.max(limits.min, chosen));
  return { sample: inside, snapped: best !== null && inside === best };
}

/**
 * The samples that an edge of region index can snap to: the edges of the
 * other regions, and the playhead when there is one.
 */
export function snapTargets(regions: readonly Region[], index: number, playhead: number | null): number[] {
  const edges = regions.flatMap((region, at) => (at === index ? [] : [region.start, region.end]));
  return playhead === null ? edges : [...edges, playhead];
}

/** Format a sample position as time, like "0:09.09". sampleRate is in Hz. */
export function at(sample: number, sampleRate: number): string {
  return time(sample / sampleRate);
}

/**
 * A length in samples as a duration, like 3.63 s. A minute or longer reads
 * like 1:15.00.
 */
export function length(samples: number, sampleRate: number): string {
  const seconds = samples / sampleRate;
  return seconds < 60 ? `${seconds.toFixed(2)} s` : time(seconds);
}

/**
 * A region's number, name, times and length in one line. An example is
 * "Region 1: Intro, 0:09.09 to 0:12.72 (3.63 s)". An unnamed region leaves
 * out the name. The band's hover text and the list row's label show it.
 */
export function regionHint(region: Region, index: number, sampleRate: number): string {
  const name = region.name ? `${region.name}, ` : "";
  return regionRange(
    index,
    name,
    at(region.start, sampleRate),
    at(region.end, sampleRate),
    length(region.end - region.start, sampleRate),
  );
}

/**
 * What's wrong with a new name, or null. Names are stored in UTF-8 and end with
 * a zero byte.
 */
export function nameProblem(name: string): string | null {
  if (name.includes("\u0000")) {
    return REGION_NAME_ZERO;
  }

  const bytes = new TextEncoder().encode(name).length;
  return bytes > REGION_NAME_BYTES ? regionNameLength(REGION_NAME_BYTES, bytes) : null;
}

/**
 * The sample of the stream under the playhead. position is the player's time
 * in seconds. Pass preview while one region plays on its own. The player's
 * time then counts from that region's start.
 */
export function playheadSample(position: number, sampleRate: number, preview: Region | null): number {
  return Math.round((preview ? preview.start : 0) + position * sampleRate);
}
