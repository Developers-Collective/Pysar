import { type Dispatch, useCallback, useMemo, useRef } from "react";
import type { SoundRow } from "../../../shared/archives";
import { receivedArchiveTab } from "./archiveHost";
import type { HeldSound } from "./soundPresence";
import type { ArchiveTab, TabAction, TabState, TabView } from "./tabState";

/** Navigation between the list and the sequence last opened from it. */
export interface TabNavigation {
  canGoBack: boolean;
  canGoForward: boolean;
  goBack(): void;
  goForward(): void;
}

/** Page-only actions on the tab shown when the action was requested. */
export interface TabViews {
  /** Show a sound in Details, or clear Details with null. */
  inspect(sound: SoundRow | null): void;
  openSequence(sound: SoundRow): void;
  showSounds(): void;

  /**
   * Change the tab's view. While the editor is open, the view under it
   * changes.
   */
  setView(view: TabView): void;

  /** Close the editor and show the list. Forward can open the editor again. */
  showList(id: string, query?: string): void;
  navigation: TabNavigation;

  /** Mark a tab's handoff from another window as applied and tell the host. */
  received(id: string): void;

  /** Mark that the arriving tab has been placed at its drop point. */
  placed(id: string): void;

  /** Clear held sounds removed by edits or undo. */
  forgetSounds(id: string, sounds: readonly HeldSound[]): void;
  setQuery(query: string): void;
  setTypes(types: number): void;

  /** Unmount the leaving tab before its state is handed to another window. */
  leave(id: string): void;
}

/**
 * Return the page-only actions on the active tab. The functions keep their
 * identity across renders. Each one acts on the tab that showed when it was
 * called.
 */
export function useTabViews(state: TabState, active: ArchiveTab | undefined, dispatch: Dispatch<TabAction>): TabViews {
  // A host snapshot may be reduced before this action. Target the tab the
  // user saw when invoking it rather than the reducer's next active tab.
  const shown = useRef(state.activeId);
  shown.current = state.activeId;

  const inspect = useCallback((sound: SoundRow | null) => dispatch({ type: "inspect", id: shown.current, sound }), []);
  const received = useCallback((id: string) => {
    dispatch({ type: "received", id });
    void receivedArchiveTab(id).catch(() => {});
  }, []);
  const placed = useCallback((id: string) => dispatch({ type: "placed", id }), []);
  const forgetSounds = useCallback((id: string, sounds: readonly HeldSound[]) => {
    dispatch({ type: "gone", id, sounds });
  }, []);
  const setView = useCallback((view: TabView) => dispatch({ type: "view", id: shown.current, view }), []);
  const showList = useCallback((id: string, query?: string) => dispatch({ type: "list", id, query }), []);
  const openSequence = useCallback((sound: SoundRow) => dispatch({ type: "sequence", id: shown.current, sound }), []);
  const showSounds = useCallback(() => dispatch({ type: "sequence", id: shown.current, sound: null }), []);
  const goBack = useCallback(() => dispatch({ type: "sequence", id: shown.current, sound: null }), []);
  const goForward = useCallback(() => dispatch({ type: "forward", id: shown.current }), []);
  const setQuery = useCallback((query: string) => dispatch({ type: "query", id: shown.current, query }), []);
  const setTypes = useCallback((types: number) => dispatch({ type: "types", id: shown.current, types }), []);
  const leave = useCallback((id: string) => dispatch({ type: "leave", id }), []);

  const canGoBack = Boolean(active?.sequence);
  const canGoForward = Boolean(active?.forwardSequence);
  const navigation = useMemo(
    () => ({ canGoBack, canGoForward, goBack, goForward }),
    [canGoBack, canGoForward, goBack, goForward],
  );

  return {
    inspect,
    received,
    placed,
    forgetSounds,
    setView,
    showList,
    openSequence,
    showSounds,
    navigation,
    setQuery,
    setTypes,
    leave,
  };
}
