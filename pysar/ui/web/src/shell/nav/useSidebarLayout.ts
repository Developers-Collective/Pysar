// Save sidebar dimensions through the host and restore them after a reload.
// New windows inherit the last saved layout across launches. The host also
// uses the layout for the View menu's Show/Hide Sidebar item.

import { useEffect, useMemo, useReducer } from "react";
import { INITIAL_SIDEBAR, parseLayout, reduceSidebar, type SidebarState } from "../../core/workspace/sidebarState";
import { getSidebarLayout, onSidebarToggleRequested, setSidebarLayout } from "../shellHost";

// Wait for 200 ms without a layout change before saving after a resize.
const SAVE_DELAY = 200;

/** Restored sidebar dimensions and actions that persist changes to the host. */
export interface SidebarLayout {
  state: SidebarState;

  /** Show or hide the sidebar. Omit shown to toggle its visibility. */
  setShown(shown?: boolean): void;
  setWidth(width: number): void;
  setEditorWidth(width: number): void;
}

/** Restore sidebar layout and save later changes to the host. */
export function useSidebarLayout(): SidebarLayout {
  const [state, dispatch] = useReducer(reduceSidebar, INITIAL_SIDEBAR);

  useEffect(() => {
    let live = true;
    const restore = (saved: unknown): void => {
      if (live) {
        dispatch({ type: "restore", layout: parseLayout(saved) });
      }
    };
    void getSidebarLayout().then(restore, () => restore(null));

    return () => {
      live = false;
    };
  }, []);

  // Save changes to the restored layout once resizing pauses.
  const { restored, shown, width, editorWidth } = state;
  useEffect(() => {
    if (!restored) {
      return;
    }

    const timer = window.setTimeout(() => {
      void setSidebarLayout({ shown, width, editorWidth }).catch(() => {});
    }, SAVE_DELAY);

    return () => window.clearTimeout(timer);
  }, [restored, shown, width, editorWidth]);

  // The View menu's Show sidebar item toggles the sidebar.
  useEffect(() => {
    return onSidebarToggleRequested(() => dispatch({ type: "shown" }));
  }, []);

  const actions = useMemo(
    () => ({
      setShown: (shown?: boolean) => dispatch({ type: "shown", shown }),
      setWidth: (width: number) => dispatch({ type: "width", width }),
      setEditorWidth: (width: number) => dispatch({ type: "editorWidth", width }),
    }),
    [],
  );

  return { state, ...actions };
}
