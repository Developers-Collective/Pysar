// Sidebar sizing keeps the user's preference separate from what fits.
// These calculations do not read the DOM or change stored preferences.

// Sidebar widths and workspace reserves are in CSS px.
const MAX_WIDTH = 480;

// The navigation can narrow to 160 px. Details on the right needs 267 px.
// Narrower than that, its labels and values wrap onto extra lines.
const MIN_WIDTHS: Record<SidebarSide, number> = { left: 160, right: 267 };
const BOTH_MIN = MIN_WIDTHS.left + MIN_WIDTHS.right;

// Leave enough room for the workspace even with both sidebars open.
const WORKSPACE_WIDTH = 240;
const WORKSPACE_GUTTERS = 16;

// Details leaves 460 px for readable sound names by default. Smaller windows
// narrow Details. Dragging can use the workspace minimum.
const ROOMY_WORKSPACE = 460;

// The editor reserves 640 px for its score and code. The Banks view
// reserves 820 px for its three columns and the Waves view 700 px for its
// wave archives beside the wave list. The Groups and Players views reserve
// 680 px for their list beside the picked group's or player's stage.
const ROOMY: Record<NonNullable<RoomyView>, number> = {
  editor: 640,
  banks: 820,
  waves: 700,
  groups: 680,
  players: 680,
};

/** A view that needs more room than the sound list, or null for the others. */
export type RoomyView = "editor" | "banks" | "waves" | "groups" | "players" | null;

/** Navigation width in px until the user resizes it. */
export const DEFAULT_LEFT = 256;

const fitWidth = (value: number, side: SidebarSide, max: number): number =>
  Math.max(MIN_WIDTHS[side], Math.min(value, max));

/** User widths. A null right width uses the remaining workspace room. */
export interface Preferred {
  left: number;
  right: number | null;
}

/** The visible widths and their current resize limits, in CSS px. */
export interface SidebarSizes {
  widths: Record<SidebarSide, number>;
  min: Record<SidebarSide, number>;
  max: Record<SidebarSide, number>;
  workspaceMin: number;
}

export type SidebarSide = "left" | "right";

/** Fit both sidebars while reserving the workspace's minimum width. */
export function sidebarSizes(
  preferred: Preferred,
  containerWidth: number,
  leftOpen: boolean,
  rightOpen: boolean,
  view: RoomyView,
): SidebarSizes {
  const budget = Math.max(BOTH_MIN, containerWidth - WORKSPACE_WIDTH - WORKSPACE_GUTTERS);
  const widest = Math.min(MAX_WIDTH, budget);
  const left = fitWidth(preferred.left, "left", widest);
  const reserve = view ? ROOMY[view] : ROOMY_WORKSPACE;
  const defaultRight = containerWidth - reserve - (leftOpen ? left : 0);
  const widths = {
    left,
    right: fitWidth(preferred.right ?? defaultRight, "right", widest),
  };

  // Scale both down when the window shrinks or the other sidebar opens.
  // Keep the preferred widths for later. Each sidebar keeps its minimum.
  if (leftOpen && rightOpen && widths.left + widths.right > budget) {
    const extra = widths.left + widths.right - BOTH_MIN;
    const available = budget - BOTH_MIN;
    widths.left = MIN_WIDTHS.left + ((widths.left - MIN_WIDTHS.left) / extra) * available;
    widths.right = budget - widths.left;
  }

  const max = {
    left: Math.min(MAX_WIDTH, budget - (rightOpen ? widths.right : 0)),
    right: Math.min(MAX_WIDTH, budget - (leftOpen ? widths.left : 0)),
  };

  return { widths, min: MIN_WIDTHS, max, workspaceMin: WORKSPACE_WIDTH + WORKSPACE_GUTTERS };
}

/**
 * Return the preferred widths after the user resizes one side, or resets it
 * when width is null. The other visible sidebar keeps the width it shows.
 */
export function resizedWidths(
  preferred: Preferred,
  sizes: SidebarSizes,
  leftOpen: boolean,
  rightOpen: boolean,
  side: SidebarSide,
  width: number | null,
): Preferred {
  const held = {
    left: leftOpen ? sizes.widths.left : preferred.left,
    right: rightOpen ? sizes.widths.right : preferred.right,
  };

  if (side === "left") {
    return { ...held, left: fitWidth(width ?? DEFAULT_LEFT, "left", sizes.max.left) };
  }

  const right = width === null ? null : fitWidth(width, "right", sizes.max.right);

  return { ...held, right };
}
