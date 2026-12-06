import { type Dispatch, useEffect, useMemo, useReducer } from "react";
import type { ArchiveState } from "../../../shared/archives";
import { showError } from "../pageErrors";
import { getArchiveState, onArchiveStateChange } from "./archiveHost";
import { groupMembers, stripTabs } from "./tabGroups";
import { type ArchiveTab, INITIAL_TABS, reduceTabs, TAB_ERRORS, type TabAction } from "./tabState";
import { type ArchiveActions, useTabActions } from "./useTabActions";
import { type TabViews, useTabViews } from "./useTabViews";

export type { ArchiveTab, TabView } from "./tabState";

/** Open archives and the actions available to the window that owns them. */
export interface Archives extends ArchiveActions, TabViews {
  tabs: ArchiveTab[];

  /** One per strip tab. A ROM's archives share a tab. */
  strip: ArchiveTab[];

  /** Archives sharing the active tab, including the active archive. */
  group: ArchiveTab[];
  activeId: string | null;
  active: ArchiveTab | undefined;
  windowCount: number;
  opening: boolean;
  openingNames: readonly string[];
}

/** Follow the host's archives while retaining each tab's page state. */
export function useArchiveTabs(): Archives {
  const [state, dispatch] = useReducer(reduceTabs, INITIAL_TABS);
  useArchiveState(dispatch);

  const active = state.tabs.find(tab => tab.id === state.activeId);
  const strip = useMemo(() => stripTabs(state.tabs, state.activeId), [state.tabs, state.activeId]);
  const group = useMemo(() => groupMembers(state.tabs, state.activeId), [state.tabs, state.activeId]);
  const views = useTabViews(state, active, dispatch);
  const actions = useTabActions(state, dispatch);

  return {
    tabs: state.tabs,
    strip,
    group,
    activeId: state.activeId,
    active,
    windowCount: state.windowCount,
    opening: state.opening,
    openingNames: state.openingNames,
    ...views,
    ...actions,
  };
}

function useArchiveState(dispatch: Dispatch<TabAction>): void {
  // Subscribe before fetching so a host change cannot fall between them.
  // The reducer rejects old snapshots. Cleanup also ignores late replies.
  useEffect(() => {
    let mounted = true;
    const receive = (snapshot: ArchiveState): void => {
      if (mounted) {
        dispatch({ type: "state", state: snapshot });
      }
    };

    const unsubscribe = onArchiveStateChange(receive);
    void getArchiveState()
      .then(receive)
      .catch(error => showError(TAB_ERRORS.load, error));

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [dispatch]);
}
