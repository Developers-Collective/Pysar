import type { ArchiveDocument, ArchiveState, SoundRow, TabHandoff } from "../../shared/archives";
import { groupIndex, groupMembers, moveGroup, stripTabs } from "./tabGroups";
import { sameSound, tabWithout, type HeldSound } from "../sounds/soundPresence";

// The reducer behind useArchiveTabs. A tab is the host's ArchiveDocument plus page-only view
// state. Each tab shows one view, picked in SidebarNav and starting with the sound list. The
// sequence editor covers the view while it's open. Revealing a sound (revealSound.ts) or
// searching from another view (src/views/viewActions.ts) switches back to the list and closes
// the editor.

export type TabView = "sounds" | "events" | "banks" | "waves" | "groups" | "players" | "history" | "problems";
export const TAB_VIEWS: readonly TabView[] = ["sounds", "events", "banks", "waves", "groups", "players", "history", "problems"];
export const DEFAULT_VIEW: TabView = "sounds";

/** Like tabViewOf, but only Alto archives get "events" and they get no "banks" or "waves" (matching
    contentViews in src/sidebar/sidebarState.ts) */
function viewFor(document: ArchiveDocument, value: unknown): TabView {
  const view = tabViewOf(value);
  const alto = document.family === "Alto";
  return (view === "events" && !alto) || ((view === "banks" || view === "waves") && alto) ? DEFAULT_VIEW : view;
}

/** value as a TabView, or DEFAULT_VIEW for anything else, like a handoff from another Pysar version */
export function tabViewOf(value: unknown): TabView {
  return TAB_VIEWS.find(view => view === value) ?? DEFAULT_VIEW;
}

export interface ArchiveTab extends ArchiveDocument {
  query: string;
  types: number;
  /** The view under the sequence editor */
  view: TabView;
  inspected: SoundRow | null;
  sequence: SoundRow | null;
  forwardSequence: SoundRow | null;
  /** The handoff from another window. App applies it before the tab renders, then tells the host. */
  arriving: TabHandoff | null;
  /** Page x where the tab was dropped from another window. ArchiveTabs places it there. */
  arrivedAt: number | null;
}

export interface TabState {
  tabs: ArchiveTab[];
  activeId: string | null;
  revision: number;
  opening: boolean;
  windowCount: number;
}

export const INITIAL_TABS: TabState = { tabs: [], activeId: null, revision: -1, opening: false, windowCount: 1 };

/** The action's tab. Defaults to the tab active at reduce time. That can differ from dispatch time. */
type OfTab = { id?: string | null };
export type TabAction = { type: "state"; state: ArchiveState } | ({ type: "query"; query: string } & OfTab) | ({ type: "types"; types: number } & OfTab)
  | ({ type: "inspect"; sound: SoundRow | null } & OfTab)
  | ({ type: "sequence"; sound: SoundRow | null } & OfTab) | ({ type: "forward" } & OfTab)
  /** Picked in the sidebar */
  | ({ type: "view"; view: TabView } & OfTab)
  /** Switches to the sound list and closes the editor (Forward reopens it). query replaces the search. */
  | { type: "list"; id: string; query?: string }
  | { type: "move"; id: string; index: number }
  | { type: "leave"; id: string } | { type: "show"; id: string }
  | { type: "received"; id: string } | { type: "placed"; id: string }
  | { type: "gone"; id: string; sounds: readonly HeldSound[] };

export function reduceTabs(state: TabState, action: TabAction): TabState {
  // Reorder now. The host's state with the new order follows. index counts the strip's tabs.
  if (action.type === "move") {
    const from = groupIndex(state.tabs, action.id);
    return from < 0 || from === action.index ? state : { ...state, tabs: moveGroup(state.tabs, action.id, action.index) };
  }
  // Activate the next tab now, as the host will. The leaving tab's views unmount and save
  // their state before the handoff.
  if (action.type === "leave") {
    const strip = stripTabs(state.tabs, state.activeId);
    const index = strip.findIndex(tab => tab.id === action.id);
    if (index < 0 || state.activeId !== action.id) return state;
    const rest = strip.filter(tab => tab.id !== action.id);
    return { ...state, activeId: rest[Math.min(index, rest.length - 1)]?.id ?? null };
  }
  // Undo "leave" if the tab stayed
  if (action.type === "show") {
    return state.tabs.some(tab => tab.id === action.id) ? { ...state, activeId: action.id } : state;
  }
  if (action.type === "received" || action.type === "placed") {
    const field = action.type === "received" ? "arriving" : "arrivedAt";
    return { ...state, tabs: state.tabs.map(tab => tab.id === action.id && tab[field] !== null ? { ...tab, [field]: null } : tab) };
  }
  const of = "id" in action && action.id !== undefined ? action.id : state.activeId;
  if (action.type === "sequence") {
    return { ...state, tabs: state.tabs.map(tab => tab.id === of ? {
      ...tab, sequence: action.sound, forwardSequence: action.sound ? null : tab.sequence,
      inspected: action.sound ?? tab.inspected,
    } : tab) };
  }
  if (action.type === "forward") {
    return { ...state, tabs: state.tabs.map(tab => tab.id === of ? {
      ...tab, sequence: tab.forwardSequence, inspected: tab.forwardSequence ?? tab.inspected, forwardSequence: null,
    } : tab) };
  }
  if (action.type === "view") {
    const active = state.tabs.find(tab => tab.id === of);
    if (!active || active.view === action.view) return state;
    return { ...state, tabs: state.tabs.map(tab => tab === active ? { ...tab, view: action.view } : tab) };
  }
  if (action.type === "list") {
    const target = state.tabs.find(tab => tab.id === action.id);
    const query = action.query ?? target?.query;
    if (!target || (target.view === "sounds" && !target.sequence && target.query === query)) return state;
    return { ...state, tabs: state.tabs.map(tab => tab === target ? {
      ...tab, view: "sounds" as const, sequence: null, forwardSequence: tab.sequence ?? tab.forwardSequence, query: query!,
    } : tab) };
  }
  if (action.type === "inspect") {
    if (state.tabs.find(tab => tab.id === of)?.inspected?.sound_id === action.sound?.sound_id) return state;
    return { ...state, tabs: state.tabs.map(tab => tab.id === of ? { ...tab, inspected: action.sound } : tab) };
  }
  // The archives sharing a tab share its search, so switching between them keeps it
  if (action.type === "query" || action.type === "types") {
    const shared = new Set(groupMembers(state.tabs, of ?? null).map(tab => tab.id));
    const change = action.type === "query" ? { query: action.query } : { types: action.types };
    return { ...state, tabs: state.tabs.map(tab => shared.has(tab.id) ? { ...tab, ...change } : tab) };
  }
  // Sounds removed or replaced at their index (useGoneSounds). Clear them from the inspector
  // and close the editor on them.
  if (action.type === "gone") {
    const tabs = state.tabs.map(tab => tab.id === action.id ? tabWithout(tab, sound => action.sounds.some(each => sameSound(each, sound))) : tab);
    return tabs.every((tab, index) => tab === state.tabs[index]) ? state : { ...state, tabs };
  }
  // A getState reply can arrive after a newer push from a menu action
  if (action.state.revision <= state.revision) return state;
  const existing = new Map(state.tabs.map((tab) => [tab.id, tab]));
  return {
    tabs: action.state.documents.map(({ handoff, ...document }) => {
      const tab = existing.get(document.id);
      // Drop sounds past the archive's count, like after undoing a paste (soundPresence.ts)
      const gone = (sound: SoundRow) => sound.sound_id >= document.summary.sound_count;
      if (tab) return tabWithout({ ...document, query: tab.query, types: tab.types, view: tab.view, sequence: tab.sequence,
        forwardSequence: tab.forwardSequence, inspected: tab.inspected, arriving: tab.arriving, arrivedAt: tab.arrivedAt }, gone);
      // A new tab, restored from its handoff if it came from another window
      return tabWithout({ ...document, query: handoff?.query ?? "", types: handoff?.types ?? 7, view: viewFor(document, handoff?.tabView),
        sequence: handoff?.sequence ?? null, forwardSequence: handoff?.forwardSequence ?? null, inspected: handoff?.inspected ?? null,
        arriving: handoff ?? null, arrivedAt: handoff?.dropX ?? null }, gone);
    }),
    activeId: action.state.activeId,
    revision: action.state.revision,
    opening: action.state.opening,
    windowCount: action.state.windowCount ?? 1,
  };
}
