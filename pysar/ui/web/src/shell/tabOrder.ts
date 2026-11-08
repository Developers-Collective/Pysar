// Tab drag geometry for ArchiveTabs: drop positions and how the other tabs make room. Positions
// are in px from the start of the strip's scroll content.

export interface TabSlot { left: number; width: number }

/** A copy of items with the item at from moved to to */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (!Number.isInteger(from) || from < 0 || from >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(Math.trunc(to) || 0, next.length)), 0, item as T);
  return next;
}

/** Clamps a dragged tab's left edge to the span of the strip's tabs */
export function clampDrag(slots: readonly TabSlot[], from: number, left: number): number {
  const dragged = slots[from], first = slots[0], last = slots[slots.length - 1];
  if (!dragged || !first || !last) return left;
  return Math.max(first.left, Math.min(left, last.left + last.width - dragged.width));
}

/** The drop index for the tab at from: past every tab whose middle its leading edge crossed, as browsers do */
export function dropIndex(slots: readonly TabSlot[], from: number, left: number): number {
  const dragged = slots[from];
  if (!dragged) return from;
  const right = left + dragged.width;
  let to = from;
  for (let index = from + 1; index < slots.length; index++) {
    const slot = slots[index]!;
    if (right > slot.left + slot.width / 2) to = index;
  }
  for (let index = from - 1; index >= 0; index--) {
    const slot = slots[index]!;
    if (left < slot.left + slot.width / 2) to = index;
  }
  return to;
}

/** The offset for the tab at index while from is dragged to to.

    size is the dragged tab's width plus the gap. */
export function shiftAside(index: number, from: number, to: number, size: number): number {
  if (index === from) return 0;
  if (from < to && index > from && index <= to) return -size;
  if (to < from && index >= to && index < from) return size;
  return 0;
}

/** index moved by step (-1 or 1), clamped to the ends */
export function stepIndex(index: number, step: number, count: number): number {
  return Math.max(0, Math.min(count - 1, index + step));
}

/** Hysteresis in px: how far past the strip a tab must go to detach, and how close to come back to reattach */
export const DETACH_DISTANCE = 28;
export const ATTACH_DISTANCE = 8;

/** Whether a dragged tab is detached from the strip.

    Always true outside the page. Otherwise it detaches DETACH_DISTANCE above or below the
    strip and reattaches within ATTACH_DISTANCE. */
export function detachedAt(x: number, y: number, strip: { top: number; bottom: number }, page: { width: number; height: number },
  detached: boolean): boolean {
  if (x < 0 || y < 0 || x >= page.width || y >= page.height) return true;
  const margin = detached ? ATTACH_DISTANCE : DETACH_DISTANCE;
  return y < strip.top - margin || y > strip.bottom + margin;
}

/** The index for a tab dropped at x from another window: after every other tab whose middle is left of x.
    from is its current index. */
export function arrivalIndex(slots: readonly TabSlot[], from: number, x: number): number {
  let index = 0;
  slots.forEach((slot, at) => { if (at !== from && slot.left + slot.width / 2 < x) index++; });
  return index;
}
