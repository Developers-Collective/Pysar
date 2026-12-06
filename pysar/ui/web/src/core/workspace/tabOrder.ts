import { clamp } from "../common";

/** Measured tab bounds in CSS px within the strip scroll content. */
export interface TabSlot {
  left: number;
  width: number;
}

/** Copy items and move the item at index from to index to. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (!Number.isInteger(from) || from < 0 || from >= next.length) {
    return next;
  }

  const [item] = next.splice(from, 1);
  const at = clamp(Math.trunc(to) || 0, 0, next.length);
  next.splice(at, 0, item!);

  return next;
}

/** Clamp a dragged tab's left edge to the span of the strip's tabs. */
export function clampDrag(slots: readonly TabSlot[], from: number, left: number): number {
  const dragged = slots[from];
  const first = slots[0];
  const last = slots.at(-1);
  if (!dragged || !first || !last) {
    return left;
  }

  const maxLeft = last.left + last.width - dragged.width;

  return Math.max(first.left, Math.min(left, maxLeft));
}

/**
 * Return the drop index for the tab at from: past every tab whose middle its
 * leading edge crossed, as browsers do.
 */
export function dropIndex(slots: readonly TabSlot[], from: number, left: number): number {
  const dragged = slots[from];
  if (!dragged) {
    return from;
  }

  const right = left + dragged.width;
  let to = from;
  for (let index = from + 1; index < slots.length; index++) {
    const slot = slots[index]!;
    if (right > slot.left + slot.width / 2) {
      to = index;
    }
  }

  for (let index = from - 1; index >= 0; index--) {
    const slot = slots[index]!;
    if (left < slot.left + slot.width / 2) {
      to = index;
    }
  }

  return to;
}

/**
 * Return the offset in CSS px for the tab at index while the tab at from is
 * dragged to index to. The tabs in between move aside by size.
 *
 * size is the dragged tab's width plus the gap.
 */
export function shiftAside(index: number, from: number, to: number, size: number): number {
  if (index === from) {
    return 0;
  }

  if (from < to && index > from && index <= to) {
    return -size;
  }

  if (to < from && index >= to && index < from) {
    return size;
  }

  return 0;
}

/** Move index by step and clamp it between 0 and count minus one. */
export function stepIndex(index: number, step: number, count: number): number {
  return Math.max(0, Math.min(count - 1, index + step));
}

/**
 * How far in CSS px a dragged tab has to move above or below the strip to
 * detach. It attaches again within ATTACH_DISTANCE. The gap between the two
 * keeps the tab from flickering at the edge.
 */
export const DETACH_DISTANCE = 28;
export const ATTACH_DISTANCE = 8;

/**
 * Return whether a dragged tab is detached from the strip.
 *
 * Always true outside the page. Otherwise the tab detaches DETACH_DISTANCE
 * above or below the strip and reattaches within ATTACH_DISTANCE.
 */
export function detachedAt(
  x: number,
  y: number,
  strip: { top: number; bottom: number },
  page: { width: number; height: number },
  detached: boolean,
): boolean {
  if (x < 0 || y < 0 || x >= page.width || y >= page.height) {
    return true;
  }

  const margin = detached ? ATTACH_DISTANCE : DETACH_DISTANCE;

  return y < strip.top - margin || y > strip.bottom + margin;
}

/**
 * Return the index for a tab dropped at x from another window: after every
 * other tab whose middle is left of x. from is the dropped tab's own index in
 * slots. That slot doesn't count.
 */
export function arrivalIndex(slots: readonly TabSlot[], from: number, x: number): number {
  let index = 0;
  for (const [at, slot] of slots.entries()) {
    if (at !== from && slot.left + slot.width / 2 < x) {
      index++;
    }
  }

  return index;
}
