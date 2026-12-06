import { clamp } from "../common";

/** The nav's width with icons only. */
export const COMPACT_WIDTH = 48;

/** Width at which names and counts become visible during a resize. */
export const LABEL_WIDTH = 104;

/** Narrowest resting width with names. */
export const LABELED_MIN = 136;

/** Width restored when names are toggled on. */
export const DEFAULT_LABELED = 176;

/** Widest nav width, so the nav can't crowd out the archive's views. */
export const MAX_WIDTH = 280;

/** Room left for content. Keep aligned with MIN_WIDTH in app/windows.py. */
export const WINDOW_ROOM = 640;

export const isLabeled = (width: number): boolean => width >= LABEL_WIDTH;

/** Return the maximum nav width for the given window width. */
export function navMax(windowWidth: number): number {
  return clamp(windowWidth - WINDOW_ROOM, COMPACT_WIDTH, MAX_WIDTH);
}

/**
 * Return the width at which the nav rests after a resize. Below LABEL_WIDTH
 * it's COMPACT_WIDTH, with icons only. Otherwise it's the width clamped to
 * LABELED_MIN..MAX_WIDTH. A non-finite width gives icons only.
 */
export function restWidth(width: number): number {
  if (!Number.isFinite(width) || !isLabeled(width)) {
    return COMPACT_WIDTH;
  }

  return clamp(Math.round(width), LABELED_MIN, MAX_WIDTH);
}

/**
 * Return the nav width that fits in the window. The width shrinks when space
 * is limited and falls back to icons when names cannot fit.
 */
export function shownWidth(width: number, windowWidth: number): number {
  const rest = restWidth(width);
  if (rest === COMPACT_WIDTH) {
    return COMPACT_WIDTH;
  }

  const max = navMax(windowWidth);

  return max < LABELED_MIN ? COMPACT_WIDTH : Math.min(rest, max);
}

/** Return the nav width for an edge drag, clamped to what the window allows. */
export function dragWidth(width: number, windowWidth: number): number {
  if (!Number.isFinite(width)) {
    return COMPACT_WIDTH;
  }

  return clamp(width, COMPACT_WIDTH, navMax(windowWidth));
}

/**
 * Apply a keyboard resize from current toward requested. Widening from icons
 * jumps straight to a width that shows names. Narrowing below LABELED_MIN
 * returns to icons only.
 */
export function steppedWidth(current: number, requested: number): number {
  if (requested > current && !isLabeled(current)) {
    return Math.max(LABELED_MIN, restWidth(requested));
  }

  if (requested < current && requested < LABELED_MIN) {
    return COMPACT_WIDTH;
  }

  return restWidth(requested);
}

/** Return the width after toggling names: icons only or DEFAULT_LABELED. */
export function toggledWidth(width: number): number {
  return isLabeled(restWidth(width)) ? COMPACT_WIDTH : DEFAULT_LABELED;
}

/**
 * Return the next focus index among count items, or null for an unrelated key.
 * Arrow keys wrap around. From index -1, down selects the first item and up
 * selects the last.
 */
export function rovingIndex(count: number, index: number, key: string): number | null {
  if (count < 1) {
    return null;
  }

  const at = index < 0 ? -1 : Math.min(index, count - 1);
  if (key === "ArrowDown") {
    return (at + 1) % count;
  }

  if (key === "ArrowUp") {
    return at < 0 ? count - 1 : (at - 1 + count) % count;
  }

  if (key === "Home") {
    return 0;
  }

  if (key === "End") {
    return count - 1;
  }

  return null;
}
