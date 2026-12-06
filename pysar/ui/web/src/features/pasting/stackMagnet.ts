// Magnet math for dragging the card stack onto the well.

/** Screen or element coordinates in CSS pixels. */
export interface Point {
  x: number;
  y: number;
}

/**
 * How close the dragged stack is to the well. At "near" the well lights up.
 * At "over" a drop pastes.
 */
export type Proximity = "far" | "near" | "over";

/**
 * Distance in px from the well's center within which the stack is over it and
 * pulled in.
 */
export const MAGNET_RADIUS = 64;

/** Distance in px within which the well lights up. */
export const NEAR_RADIUS = 168;

// Fraction of the remaining distance pulled at the well's center.
const MAGNET_PULL = 0.85;

/**
 * Pull the dragged stack toward the well, and say how close it is.
 *
 * start is the stack's center without any translate. offset is the
 * translate that follows the pointer. well is the well's center. All three
 * are in px.
 *
 * Within MAGNET_RADIUS the returned offset moves part of the way to the
 * well. The pull falls to zero at MAGNET_RADIUS so the stack doesn't jump
 * when it enters.
 */
export function dragPlace(start: Point, offset: Point, well: Point): { offset: Point; proximity: Proximity } {
  const dx = well.x - (start.x + offset.x);
  const dy = well.y - (start.y + offset.y);
  const distance = Math.hypot(dx, dy);
  if (distance >= MAGNET_RADIUS) {
    return { offset, proximity: distance < NEAR_RADIUS ? "near" : "far" };
  }

  const pull = MAGNET_PULL * (1 - (distance / MAGNET_RADIUS) ** 2);
  return { offset: { x: offset.x + dx * pull, y: offset.y + dy * pull }, proximity: "over" };
}

/**
 * Card transforms in degrees and px. The first card is in front, the second
 * fans left and the third right.
 */
export function fanOf(count: number): {
  rotate: number;
  x: number;
  y: number;
}[] {
  if (count <= 1) {
    return [{ rotate: 0, x: 0, y: 0 }];
  }

  if (count === 2) {
    return [
      { rotate: 2, x: 6, y: 0 },
      { rotate: -6, x: -10, y: 4 },
    ];
  }

  return [
    { rotate: 0, x: 0, y: 0 },
    { rotate: -6, x: -16, y: 5 },
    { rotate: 6, x: 16, y: 5 },
  ];
}
