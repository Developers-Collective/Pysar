import { clamp } from "../common";
import { COMPACT_WIDTH, restWidth } from "./navLayout";
import type { TabView } from "./tabState";

/** The tab's views and Archive info. Archive info opens in Details. */
export type NavItem = TabView | "info";

/**
 * The views at the top of the nav. They show the archive's content.
 * NAV_TOOLS and NAV_BOTTOM sit together at the bottom edge, with the tools
 * above Archive info.
 */
export const NAV_CONTENT: readonly TabView[] = ["sounds", "events", "banks", "waves", "groups", "players"];
export const NAV_TOOLS: readonly TabView[] = ["history", "problems"];
export const NAV_TOP: readonly TabView[] = [...NAV_CONTENT, ...NAV_TOOLS];
export const NAV_BOTTOM: readonly NavItem[] = ["info"];

// Alto collections are recordings with SLink events around them. They have no
// banks or waves.
const ALTO_VIEWS: readonly TabView[] = ["sounds", "events", "groups", "players"];

/**
 * Return the nav's content views for an archive family. Only Alto has Events,
 * and Alto has no Banks or Waves.
 */
export function contentViews(family: string | undefined): readonly TabView[] {
  return family === "Alto" ? ALTO_VIEWS : NAV_CONTENT.filter(view => view !== "events");
}

/** Display names for the nav, its tooltips and the view headers. */
export const VIEW_NAMES: Record<NavItem, string> = {
  sounds: "Sounds",
  events: "Events",
  banks: "Banks",
  waves: "Waves",
  groups: "Groups",
  players: "Players",
  history: "Version control",
  problems: "Problems",
  info: "Archive info",
};

/**
 * Return a view's name for the archive family. Alto uses Mix for its mix groups
 * and buses. JAudio uses Categories for its sound table because it has no
 * players.
 */
export function viewName(view: NavItem, family: string | undefined): string {
  if (view !== "players") {
    return VIEW_NAMES[view];
  }

  if (family === "Alto") {
    return "Mix";
  }

  if (family?.startsWith("JAudio")) {
    return "Categories";
  }

  return VIEW_NAMES[view];
}

/** Initial sequence editor navigator width in CSS pixels. */
export const DEFAULT_EDITOR_WIDTH = 256;

// Accepted navigator width range in CSS px before fitting it to the window.
const EDITOR_MIN = 120;
const EDITOR_MAX = 960;

/** Sidebar visibility and widths saved by the host. */
export interface SidebarLayout {
  /** Whether the left sidebar shows: the nav, or the editor's navigator. */
  shown: boolean;

  /** Nav width in CSS pixels. */
  width: number;

  /** Sequence editor navigator width in CSS pixels. */
  editorWidth: number;
}

export const DEFAULT_LAYOUT: SidebarLayout = { shown: true, width: COMPACT_WIDTH, editorWidth: DEFAULT_EDITOR_WIDTH };

/** Sidebar layout with a guard against saving before restoration. */
export interface SidebarState extends SidebarLayout {
  /** Whether the host's layout has arrived. Nothing is saved before that. */
  restored: boolean;
}

export const INITIAL_SIDEBAR: SidebarState = { ...DEFAULT_LAYOUT, restored: false };

/** Host restoration or a user change to the sidebar layout. */
export type SidebarAction =
  /** Restore the saved layout when the window opens. */
  | { type: "restore"; layout: SidebarLayout }

  /**
   * Show or hide the sidebar, from the toolbar button, the View menu or
   * Escape in the editor. Without shown, the action toggles the sidebar.
   */
  | { type: "shown"; shown?: boolean }
  | { type: "width"; width: number }
  | { type: "editorWidth"; width: number };

/** Apply a sidebar action. Return the same state when nothing changes. */
export function reduceSidebar(state: SidebarState, action: SidebarAction): SidebarState {
  switch (action.type) {
    case "restore":
      return { ...state, ...action.layout, restored: true };
    case "shown": {
      const shown = action.shown ?? !state.shown;
      return shown === state.shown ? state : { ...state, shown };
    }
    case "width": {
      const width = restWidth(action.width);
      return width === state.width ? state : { ...state, width };
    }
    case "editorWidth": {
      const width = editorWidth(action.width);
      return width === null || width === state.editorWidth ? state : { ...state, editorWidth: width };
    }
  }
}

/** Extract the layout fields saved by the host. */
export function layoutOf(state: SidebarLayout): SidebarLayout {
  const { shown, width, editorWidth } = state;
  return { shown, width, editorWidth };
}

/**
 * Read the layout that the host saved. A missing or malformed field gets its
 * default. That happens with a layout from another Pysar version.
 */
export function parseLayout(value: unknown): SidebarLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return DEFAULT_LAYOUT;
  }

  const saved = value as Record<string, unknown>;

  return {
    shown: typeof saved.shown === "boolean" ? saved.shown : DEFAULT_LAYOUT.shown,
    width: typeof saved.width === "number" ? restWidth(saved.width) : DEFAULT_LAYOUT.width,
    editorWidth: editorWidth(saved.editorWidth) ?? DEFAULT_LAYOUT.editorWidth,
  };
}

/**
 * Round a navigator width and clamp it between EDITOR_MIN and EDITOR_MAX.
 * Return null for anything but a finite number. The sidebar fits the width
 * to the window later.
 */
function editorWidth(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }

  return Math.round(clamp(value, EDITOR_MIN, EDITOR_MAX));
}
