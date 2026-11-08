// Left sidebar layout: whether it shows and its two widths.
//
// The sidebar is hidden by default. Shown, it holds the icon nav (SidebarNav.tsx). While the
// active tab shows the sequence editor, the editor's navigator takes its place
// (SidebarTakeover in shell/Sidebar.tsx) at a width of its own. useSidebarLayout.ts holds this
// state and saves it through the host (app/sidebar_layout.py).
import { COMPACT_WIDTH, restWidth } from "./navLayout";
import type { TabView } from "../shell/tabState";

/** What the nav shows: the tab's views, and Archive Info, which opens in the inspector */
export type NavItem = TabView | "info";

/** The nav's views from the top: archive content, then NAV_TOOLS after a divider. NAV_BOTTOM
    sits at the bottom edge. */
export const NAV_CONTENT: readonly TabView[] = ["sounds", "events", "banks", "waves", "groups", "players"];
// Alto collections are recordings with SLink events around them: no banks or waves
const ALTO_VIEWS: readonly TabView[] = ["sounds", "events", "groups", "players"];
export function contentViews(family: string | undefined): readonly TabView[] {
  return family === "Alto" ? ALTO_VIEWS : NAV_CONTENT.filter(view => view !== "events");
}
export const NAV_TOOLS: readonly TabView[] = ["history", "problems"];
export const NAV_TOP: readonly TabView[] = [...NAV_CONTENT, ...NAV_TOOLS];
export const NAV_BOTTOM: readonly NavItem[] = ["info"];

/** Display names for the nav, its tooltips and the view headers */
export const VIEW_NAMES: Record<NavItem, string> = {
  sounds: "Sounds", events: "Events", banks: "Banks", waves: "Waves", groups: "Groups", players: "Players",
  history: "Version control", problems: "Problems", info: "Archive info",
};

/** A view's name for an archive's family. Alto's Players view lists mix groups and buses, so it's
    Mix there. JAudio stores no players, so its view lists the sound table's categories. */
export function viewName(view: NavItem, family: string | undefined): string {
  if (view !== "players") return VIEW_NAMES[view];
  return family === "Alto" ? "Mix" : family?.startsWith("JAudio") ? "Categories" : VIEW_NAMES[view];
}

/** Width of the sequence editor's navigator until the user resizes it */
export const DEFAULT_EDITOR_WIDTH = 256;
const EDITOR_WIDTHS = [120, 960] as const;

/** The layout the host keeps (desktop.getSidebarLayout) */
export interface SidebarLayout {
  shown: boolean;
  /** Nav width (navLayout.ts) */
  width: number;
  /** Width while the sequence editor's navigator shows */
  editorWidth: number;
}

export const DEFAULT_LAYOUT: SidebarLayout = { shown: false, width: COMPACT_WIDTH, editorWidth: DEFAULT_EDITOR_WIDTH };

export interface SidebarState extends SidebarLayout {
  /** The host's layout has arrived. Nothing is saved before that. */
  restored: boolean;
}

export const INITIAL_SIDEBAR: SidebarState = { ...DEFAULT_LAYOUT, restored: false };

export type SidebarAction =
  /** The host's layout, on window open */
  | { type: "restore"; layout: SidebarLayout }
  /** Show or hide (toolbar button, View menu, Escape in the editor). Toggles without shown. */
  | { type: "shown"; shown?: boolean }
  | { type: "width"; width: number }
  | { type: "editorWidth"; width: number };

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

/** The part of the state the host keeps */
export function layoutOf(state: SidebarLayout): SidebarLayout {
  const { shown, width, editorWidth } = state;
  return { shown, width, editorWidth };
}

/** Validates the host's layout. Missing or malformed fields get defaults, e.g. from another
    Pysar version. */
export function parseLayout(value: unknown): SidebarLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_LAYOUT;
  const saved = value as Record<string, unknown>;
  return {
    shown: typeof saved.shown === "boolean" ? saved.shown : DEFAULT_LAYOUT.shown,
    width: typeof saved.width === "number" ? restWidth(saved.width) : DEFAULT_LAYOUT.width,
    editorWidth: editorWidth(saved.editorWidth) ?? DEFAULT_LAYOUT.editorWidth,
  };
}

/** Clamps an editor sidebar width, or null for a non-number. useSidebarWidths fits it to the
    window later. */
function editorWidth(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(Math.max(EDITOR_WIDTHS[0], Math.min(value, EDITOR_WIDTHS[1])));
}
