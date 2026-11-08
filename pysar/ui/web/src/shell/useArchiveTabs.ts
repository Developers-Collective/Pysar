import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import type { ArchiveState, SoundRow, TabDetach, TabDrop, TabHandoff } from "../../shared/archives";
import { showError } from "./ArchiveErrors";
import { groupIndex, groupMembers, stripTabs } from "./tabGroups";
import { INITIAL_TABS, reduceTabs, type TabView } from "./tabState";
import type { HeldSound } from "../sounds/soundPresence";

export type { ArchiveTab, TabView } from "./tabState";

export function useArchiveTabs() {
  const [state, dispatch] = useReducer(reduceTabs, INITIAL_TABS);
  useEffect(() => {
    let mounted = true;
    const receive = (snapshot: ArchiveState) => { if (mounted) dispatch({ type: "state", state: snapshot }); };
    const unsubscribe = window.desktop.onArchiveStateChange(receive);
    void window.desktop.getArchiveState().then(receive).catch(error => showError("Couldn't show the open archives", error));
    return () => { mounted = false; unsubscribe(); };
  }, []);

  const active = state.tabs.find((tab) => tab.id === state.activeId);
  const strip = useMemo(() => stripTabs(state.tabs, state.activeId), [state.tabs, state.activeId]);
  const group = useMemo(() => groupMembers(state.tabs, state.activeId), [state.tabs, state.activeId]);
  // The tab the page shows now. Actions target it even if a host state with another active
  // tab is reduced first.
  const shown = useRef(state.activeId);
  shown.current = state.activeId;
  // Lets the callbacks below read the current state while keeping a stable identity
  const latest = useRef(state);
  latest.current = state;
  const inspect = useCallback((sound: SoundRow | null) => dispatch({ type: "inspect", id: shown.current, sound }), []);
  const received = useCallback((id: string) => {
    dispatch({ type: "received", id });
    void window.desktop.receivedArchiveTab(id).catch(() => {});
  }, []);
  const placed = useCallback((id: string) => dispatch({ type: "placed", id }), []);
  const forgetSounds = useCallback((id: string, sounds: readonly HeldSound[]) => dispatch({ type: "gone", id, sounds }), []);
  const setView = useCallback((view: TabView) => dispatch({ type: "view", id: shown.current, view }), []);
  const showList = useCallback((id: string, query?: string) => dispatch({ type: "list", id, query }), []);
  const openSequence = useCallback((sound: SoundRow) => dispatch({ type: "sequence", id: shown.current, sound }), []);
  const showSounds = useCallback(() => dispatch({ type: "sequence", id: shown.current, sound: null }), []);
  const goBack = useCallback(() => dispatch({ type: "sequence", id: shown.current, sound: null }), []);
  const goForward = useCallback(() => dispatch({ type: "forward", id: shown.current }), []);
  const canGoBack = Boolean(active?.sequence);
  const canGoForward = Boolean(active?.forwardSequence);
  const navigation = useMemo(() => ({ canGoBack, canGoForward, goBack, goForward }), [canGoBack, canGoForward, goBack, goForward]);
  const open = useCallback(() => { void window.desktop.openArchive().catch(error => showError("Couldn't open an archive", error)); }, []);
  const select = useCallback((id: string) => {
    void window.desktop.selectArchive(id).catch(error => showError("Couldn't switch archives", error));
  }, []);
  // The host asks about unsaved work first
  const close = useCallback((id: string) => { void window.desktop.closeArchive(id).catch(error => showError("Couldn't close the archive", error)); }, []);
  const closeOthers = useCallback((id: string) => {
    void window.desktop.closeOtherArchives(id).catch(error => showError("Couldn't close the other archives", error));
  }, []);
  const reveal = useCallback((id: string) => {
    void window.desktop.revealArchive(id).catch(error => showError("Couldn't show the archive's file", error));
  }, []);
  const rename = useCallback((id: string, name: string | null) => {
    void window.desktop.renameArchiveTab(id, name).catch(error => showError("Couldn't rename the tab", error));
  }, []);
  // Optimistic move. Revert if the host fails.
  const move = useCallback((id: string, index: number) => {
    const from = groupIndex(latest.current.tabs, id);
    if (from < 0) return;
    dispatch({ type: "move", id, index });
    void window.desktop.moveArchiveTab(id, index).catch(error => {
      dispatch({ type: "move", id, index: from });
      showError("Couldn't move the tab", error);
    });
  }, []);
  const leave = useCallback((id: string) => dispatch({ type: "leave", id }), []);
  const detach = useCallback((id: string, handoff: TabHandoff, drop?: TabDrop): Promise<boolean> =>
    window.desktop.detachArchiveTab(id, handoff, drop).then((result: TabDetach) => {
      if (result === "none") dispatch({ type: "show", id });
      return result !== "none";
    }, (error: unknown) => {
      dispatch({ type: "show", id });
      showError("Couldn't move the tab to another window", error);
      return false;
    }), []);
  const setQuery = useCallback((query: string) => dispatch({ type: "query", id: shown.current, query }), []);
  const setTypes = useCallback((types: number) => dispatch({ type: "types", id: shown.current, types }), []);
  const setSafeMode = useCallback((enabled: boolean) => {
    const { tabs, activeId } = latest.current;
    const active = tabs.find((tab) => tab.id === activeId);
    if (active) void window.desktop.setSafeMode(active.id, enabled).catch(error => showError("Couldn't change safe mode", error));
  }, []);
  return {
    tabs: state.tabs,
    /** One per tab in the strip. A ROM's archives share a tab (tabGroups.ts). */
    strip,
    /** The archives sharing the active tab, for the header's ArchiveSwitcher */
    group,
    activeId: state.activeId,
    active,
    windowCount: state.windowCount,
    inspect,
    openSequence,
    showSounds,
    /** Sets the active tab's view, under the sequence editor if it's open */
    setView,
    /** Switches a tab to its sound list and closes the editor (Forward reopens it). query replaces the search. */
    showList,
    navigation,
    opening: state.opening,
    open,
    select,
    close,
    closeOthers,
    reveal,
    /** Sets or resets (null) a tab name. The change arrives with the host's next state. */
    rename,
    move,
    /** Activates the next tab before a detach, as the host will (see "leave" in tabState.ts) */
    leave,
    /** desktop.detachArchiveTab. Resolves to whether the tab left. If not, it's shown again. */
    detach,
    received,
    placed,
    /** Clears sounds the archive no longer has from its tab (useGoneSounds) */
    forgetSounds,
    setQuery,
    setTypes,
    setSafeMode,
  };
}
