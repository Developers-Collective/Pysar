// Widths of the sidebar nav (SidebarNav.tsx) and its arrow-key navigation.
//
// Below LABEL_WIDTH the nav shows icons only. A release between LABEL_WIDTH and LABELED_MIN
// snaps to LABELED_MIN. That avoids names cut down to a letter or two. A window too narrow for
// the names shows icons only but keeps the saved width.
import { clamp } from "../common";

/** Icons only */
export const COMPACT_WIDTH = 48;
/** Names and counts show from this width on */
export const LABEL_WIDTH = 104;
/** Narrowest resting width with names */
export const LABELED_MIN = 136;
/** Width the names come back at when toggled on */
export const DEFAULT_LABELED = 176;
export const MAX_WIDTH = 280;
/** Room the nav leaves for the workspace and inspector. Matches MIN_WIDTH in app/windows.py. */
export const WINDOW_ROOM = 640;

export const isLabeled = (width: number) => width >= LABEL_WIDTH;

/** Widest the nav can be in a window this wide */
export function navMax(windowWidth: number): number {
  return clamp(windowWidth - WINDOW_ROOM, COMPACT_WIDTH, MAX_WIDTH);
}

/** Snaps a width to icons only below LABEL_WIDTH, else to LABELED_MIN..MAX_WIDTH. A non-finite
    width gives icons only. */
export function restWidth(width: number): number {
  if (!Number.isFinite(width) || !isLabeled(width)) return COMPACT_WIDTH;
  return clamp(Math.round(width), LABELED_MIN, MAX_WIDTH);
}

/** The width actually shown. It shrinks when the window lacks room and drops to icons only when
    the names don't fit at all. */
export function shownWidth(width: number, windowWidth: number): number {
  const rest = restWidth(width);
  if (rest === COMPACT_WIDTH) return COMPACT_WIDTH;
  const max = navMax(windowWidth);
  return max < LABELED_MIN ? COMPACT_WIDTH : Math.min(rest, max);
}

/** Width during an edge drag: the pointer position, clamped to what the window allows */
export function dragWidth(width: number, windowWidth: number): number {
  return Number.isFinite(width) ? clamp(width, COMPACT_WIDTH, navMax(windowWidth)) : COMPACT_WIDTH;
}

/** One keyboard step on the edge (arrows, Home, End) from current toward requested. Widening
    from icons only jumps straight to the names. Narrowing below LABELED_MIN drops back to icons
    only. */
export function steppedWidth(current: number, requested: number): number {
  if (requested > current && !isLabeled(current)) return Math.max(LABELED_MIN, restWidth(requested));
  if (requested < current && requested < LABELED_MIN) return COMPACT_WIDTH;
  return restWidth(requested);
}

/** Toggles the names: double-click or Enter on the edge, or Show/Hide Names in the menu */
export function toggledWidth(width: number): number {
  return isLabeled(restWidth(width)) ? COMPACT_WIDTH : DEFAULT_LABELED;
}

/** Next focus index among count items, or null for a key that doesn't move focus. The arrows
    wrap around. From index -1, down goes to the first item and up to the last. */
export function rovingIndex(count: number, index: number, key: string): number | null {
  if (count < 1) return null;
  const at = index < 0 ? -1 : Math.min(index, count - 1);
  if (key === "ArrowDown") return (at + 1) % count;
  if (key === "ArrowUp") return at < 0 ? count - 1 : (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
