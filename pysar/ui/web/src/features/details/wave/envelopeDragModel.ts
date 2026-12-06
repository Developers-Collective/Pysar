// How a drag on the envelope graph turns into envelope values, and which
// handle a press grabs when handles overlap.

import {
  attackMilliseconds,
  decayMilliseconds,
  type Envelope,
  holdMilliseconds,
  releaseMilliseconds,
  sustainLevel,
} from "./envelope";
import {
  type EnvelopePartName,
  FLOOR,
  type GraphLayout,
  type Handle,
  LEAD,
  MAX,
  ONCE_END,
  ORDER,
  scaled,
  unscaled,
} from "./envelopeLayout";

/**
 * Find the value from 0 to 127 whose duration is closest to target on the
 * graph's log scale. Both length's result and target are milliseconds.
 */
export function closestValue(length: (value: number) => number, target: number): number {
  const goal = scaled(target);
  let best = 0;
  let distance = Infinity;
  for (let value = 0; value <= MAX; value++) {
    const off = Math.abs(scaled(length(value)) - goal);
    if (off < distance - 1e-9) {
      best = value;
      distance = off;
    }
  }
  return best;
}

/**
 * The sustain value whose level is closest to y. y runs from 0 at the top of
 * the graph (full volume) to 1 at the bottom, where the sustain is 0.
 */
export function sustainAt(y: number): number {
  if (y >= 1) {
    return 0;
  }

  const level = Math.max(0, y) * FLOOR;
  let best = MAX;
  let distance = Infinity;
  for (let value = MAX; value >= 0; value--) {
    const off = Math.abs(sustainLevel(value) - level);
    if (off < distance - 1e-9) {
      best = value;
      distance = off;
    }
  }
  return best;
}

/**
 * The value a part gets when its handle is dragged to (x, y). layout is the
 * graph's layout from when the drag started.
 */
export function dragValue(
  part: EnvelopePartName,
  layout: GraphLayout,
  envelope: Envelope,
  clock: number,
  x: number,
  y: number,
): number {
  if (part === "sustain") {
    return sustainAt(y);
  }

  const { frame, starts } = layout;
  let ms: number;
  if (frame.kind === "held") {
    ms = unscaled((x - starts[part]) / frame.unit);
  } else {
    const time = (place: number) => unscaled(((place - LEAD) * frame.scale) / (ONCE_END - LEAD));
    ms = time(x) - time(starts[part]);
  }
  if (part === "attack") {
    return closestValue(value => attackMilliseconds(value) * clock, ms);
  }

  if (part === "hold") {
    return closestValue(value => holdMilliseconds(value) * clock, ms);
  }

  if (part === "decay") {
    return closestValue(value => decayMilliseconds(value, envelope.sustain) * clock, ms);
  }

  return closestValue(value => releaseMilliseconds(value, envelope.sustain) * clock, ms);
}

/**
 * The handle that a press grabs once the pointer has moved by dx and dy.
 * candidates are the handles under the press.
 *
 * Handles can overlap, like attack and hold when there is no hold. The
 * movement picks one of them. A vertical move prefers a handle that moves up
 * and down. A move to the right takes the later part, any other move the
 * earlier part.
 */
export function grabbed(candidates: readonly Handle[], dx: number, dy: number): Handle | null {
  if (!candidates.length) {
    return null;
  }

  if (candidates.length === 1) {
    return candidates[0]!;
  }

  const vertical = Math.abs(dy) > Math.abs(dx);
  const along = candidates.filter(each => (each.axis === "y") === vertical);
  const pool = along.length ? along : [...candidates];
  pool.sort((a, b) => ORDER.indexOf(a.part) - ORDER.indexOf(b.part));
  return dx > 0 && !vertical ? pool.at(-1)! : pool[0]!;
}
