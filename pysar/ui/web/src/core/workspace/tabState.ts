import type { ArchiveDocument, ArchiveState, SoundRow, TabHandoff } from "../../../shared/archives";
import { type HeldSound, sameSound, tabWithout } from "./soundPresence";
import { groupIndex, groupMembers, moveGroup, stripTabs } from "./tabGroups";

export type TabView = "sounds" | "events" | "banks" | "waves" | "groups" | "players" | "history" | "problems";
export const TAB_VIEWS: readonly TabView[] = [
  "sounds",
  "events",
  "banks",
  "waves",
  "groups",
  "players",
  "history",
  "problems",
];
export const DEFAULT_VIEW: TabView = "sounds";

/**
 * Return the view that a new tab of document opens on.
 */
function viewFor(document: ArchiveDocument, value: unknown): TabView {
  const view = tabViewOf(value);
  const alto = document.family === "Alto";
  if (view === "events" && !alto) {
    return DEFAULT_VIEW;
  }

  if ((view === "banks" || view === "waves") && alto) {
    return DEFAULT_VIEW;
  }

  return view;
}

/**
 * Return the view that value names, or DEFAULT_VIEW for anything else. A
 * handoff may come from another Pysar version with views that this one
 * doesn't know.
 */
export function tabViewOf(value: unknown): TabView {
  return TAB_VIEWS.find(view => view === value) ?? DEFAULT_VIEW;
}

/**
 * An open archive as the host sends it, plus the page state that its tab
 * keeps while hidden.
 */
export interface ArchiveTab extends ArchiveDocument {
  query: string;
  types: number;

  /** The view under the sequence editor. */
  view: TabView;

  /** The sound that Details shows. */
  inspected: SoundRow | null;

  /** The sound open in the sequence editor. */
  sequence: SoundRow | null;

  /** The sequence that Forward reopens after the editor closes. */
  forwardSequence: SoundRow | null;

  /**
   * View state from another window. App applies it before the tab renders and
   * then tells the host the handoff is complete.
   */
  arriving: TabHandoff | null;

  /** Drop position from another window, in page CSS pixels along x. */
  arrivedAt: number | null;
}

/** Open archives and the last host revision accepted by the window. */
export interface TabState {
  tabs: ArchiveTab[];
  activeId: string | null;
  revision: number;

  /** An open dialog is up or archives are opening. */
  opening: boolean;

  /** Names of the files that open now, the current one first. */
  openingNames: readonly string[];
  windowCount: number;
}

export const INITIAL_TABS: TabState = {
  tabs: [],
  activeId: null,
  revision: -1,
  opening: false,
  openingNames: [],
  windowCount: 1,
};

/** Error titles for tab actions. The host's message shows under the title. */
export const TAB_ERRORS = {
  load: "Couldn't show the open archives",
  open: "Couldn't open an archive",
  select: "Couldn't switch archives",
  close: "Couldn't close the tab",
  closeOthers: "Couldn't close the other tabs",
  reveal: "Couldn't show the archive's file",
  rename: "Couldn't rename the tab",
  move: "Couldn't move the tab",
  detach: "Couldn't move the tab to another window",
};

/**
 * The tab that an action changes. Without an id, the action changes the tab
 * that is active when the reducer runs. That tab can differ from the one that
 * was active at dispatch.
 */
type OfTab = { id?: string | null };

/** A host snapshot or a change to the page state of an open tab. */
export type TabAction =
  | { type: "state"; state: ArchiveState }
  | ({ type: "query"; query: string } & OfTab)
  | ({ type: "types"; types: number } & OfTab)
  | ({ type: "inspect"; sound: SoundRow | null } & OfTab)
  | ({ type: "sequence"; sound: SoundRow | null } & OfTab)
  | ({ type: "forward" } & OfTab)

  /** Select a sidebar view. */
  | ({ type: "view"; view: TabView } & OfTab)

  /**
   * Switch to the sound list and close the editor. Forward opens the editor
   * again. Pass query to replace the search.
   */
  | {
      type: "list";
      id: string;
      query?: string;
    }
  | {
      type: "move";
      id: string;
      index: number;
    }
  | { type: "leave"; id: string }
  | { type: "show"; id: string }
  | { type: "received"; id: string }
  | { type: "placed"; id: string }
  | {
      type: "gone";
      id: string;
      sounds: readonly HeldSound[];
    };

/** Apply host snapshots and page actions without losing hidden view state. */
export function reduceTabs(state: TabState, action: TabAction): TabState {
  if (action.type === "state") {
    return receiveState(state, action.state);
  }

  if (
    action.type === "move" ||
    action.type === "leave" ||
    action.type === "show" ||
    action.type === "received" ||
    action.type === "placed"
  ) {
    return reduceHandoff(state, action);
  }

  const id = "id" in action && action.id !== undefined ? action.id : state.activeId;

  // The archives of one ROM share a strip tab, and they share its search too.
  if (action.type === "query" || action.type === "types") {
    const shared = new Set(groupMembers(state.tabs, id ?? null).map(tab => tab.id));
    const change = action.type === "query" ? { query: action.query } : { types: action.types };

    return { ...state, tabs: state.tabs.map(tab => (shared.has(tab.id) ? { ...tab, ...change } : tab)) };
  }

  // Removed or replaced sounds must leave Details and the editor together.
  if (action.type === "gone") {
    const gone = (sound: SoundRow): boolean => action.sounds.some(each => sameSound(each, sound));
    const tabs = state.tabs.map(tab => (tab.id === action.id ? tabWithout(tab, gone) : tab));

    return tabs.every((tab, index) => tab === state.tabs[index]) ? state : { ...state, tabs };
  }

  return reduceView(state, action, id);
}

type HandoffAction = Extract<TabAction, { type: "move" | "leave" | "show" | "received" | "placed" }>;
type ViewAction = Extract<TabAction, { type: "sequence" | "forward" | "view" | "list" | "inspect" }>;

function reduceHandoff(state: TabState, action: HandoffAction): TabState {
  // Move now. The host's reordered snapshot follows. index counts strip tabs.
  if (action.type === "move") {
    const from = groupIndex(state.tabs, action.id);
    if (from < 0 || from === action.index) {
      return state;
    }

    return { ...state, tabs: moveGroup(state.tabs, action.id, action.index) };
  }

  // Unmount the leaving tab so its views save before the handoff reads them.
  if (action.type === "leave") {
    const strip = stripTabs(state.tabs, state.activeId);
    const index = strip.findIndex(tab => tab.id === action.id);
    if (index < 0 || state.activeId !== action.id) {
      return state;
    }

    const rest = strip.filter(tab => tab.id !== action.id);

    return { ...state, activeId: rest[Math.min(index, rest.length - 1)]?.id ?? null };
  }

  // Undo "leave" when the host keeps the tab in this window.
  if (action.type === "show") {
    return state.tabs.some(tab => tab.id === action.id) ? { ...state, activeId: action.id } : state;
  }

  const field = action.type === "received" ? "arriving" : "arrivedAt";
  const tabs = state.tabs.map(tab => (tab.id === action.id && tab[field] !== null ? { ...tab, [field]: null } : tab));

  return { ...state, tabs };
}

/**
 * Return whether two rows say the same about a sound. The list hands out a new
 * row object for every page it fetches, so most rows it reports are equal to
 * the one before. An edit changes a row's facts: the name, the type or the
 * states.
 */
const sameRow = (one: SoundRow | null, other: SoundRow | null): boolean =>
  one === other || JSON.stringify(one) === JSON.stringify(other);

function reduceView(state: TabState, action: ViewAction, id: string | null): TabState {
  if (action.type === "list") {
    return showList(state, action.id, action.query);
  }

  const active = state.tabs.find(tab => tab.id === id);
  if (action.type === "view" && (!active || active.view === action.view)) {
    return state;
  }

  if (action.type === "inspect" && sameRow(active?.inspected ?? null, action.sound)) {
    return state;
  }

  const tabs = state.tabs.map(tab => {
    if (action.type === "view") {
      return tab === active ? { ...tab, view: action.view } : tab;
    }

    if (tab.id !== id) {
      return tab;
    }

    if (action.type === "inspect") {
      return { ...tab, inspected: action.sound };
    }

    if (action.type === "sequence") {
      return {
        ...tab,
        sequence: action.sound,
        forwardSequence: action.sound ? null : tab.sequence,
        inspected: action.sound ?? tab.inspected,
      };
    }

    return {
      ...tab,
      sequence: tab.forwardSequence,
      inspected: tab.forwardSequence ?? tab.inspected,
      forwardSequence: null,
    };
  });

  return { ...state, tabs };
}

function showList(state: TabState, id: string, requested?: string): TabState {
  const target = state.tabs.find(tab => tab.id === id);
  if (!target) {
    return state;
  }

  const query = requested ?? target.query;
  if (target.view === "sounds" && !target.sequence && target.query === query) {
    return state;
  }

  const listed: ArchiveTab = {
    ...target,
    view: "sounds",
    sequence: null,
    forwardSequence: target.sequence ?? target.forwardSequence,
    query,
  };
  const tabs = state.tabs.map(tab => (tab === target ? listed : tab));

  return { ...state, tabs };
}

function receiveState(state: TabState, incoming: ArchiveState): TabState {
  // A getState reply can arrive after a newer push from a menu action.
  if (incoming.revision <= state.revision) {
    return state;
  }

  const existing = new Map(state.tabs.map(tab => [tab.id, tab]));

  return {
    tabs: incoming.documents.map(document => receiveTab(document, existing.get(document.id))),
    activeId: incoming.activeId,
    revision: incoming.revision,
    opening: incoming.opening,
    openingNames: incoming.openingNames ?? [],
    windowCount: incoming.windowCount ?? 1,
  };
}

function receiveTab({ handoff, ...document }: ArchiveDocument, tab: ArchiveTab | undefined): ArchiveTab {
  // Undoing a paste can remove sounds past the archive's new count.
  const gone = (sound: SoundRow): boolean => sound.sound_id >= document.summary.sound_count;
  if (tab) {
    return tabWithout(
      {
        ...document,
        query: tab.query,
        types: tab.types,
        view: tab.view,
        sequence: tab.sequence,
        forwardSequence: tab.forwardSequence,
        inspected: tab.inspected,
        arriving: tab.arriving,
        arrivedAt: tab.arrivedAt,
      },
      gone,
    );
  }

  // A new tab may bring its page state from another window. Without that
  // state the tab searches all kinds (types 7).
  return tabWithout(
    {
      ...document,
      query: handoff?.query ?? "",
      types: handoff?.types ?? 7,
      view: viewFor(document, handoff?.tabView),
      sequence: handoff?.sequence ?? null,
      forwardSequence: handoff?.forwardSequence ?? null,
      inspected: handoff?.inspected ?? null,
      arriving: handoff ?? null,
      arrivedAt: handoff?.dropX ?? null,
    },
    gone,
  );
}
