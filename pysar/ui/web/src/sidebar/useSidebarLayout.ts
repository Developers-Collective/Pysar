import { useEffect, useMemo, useReducer } from "react";
import { INITIAL_SIDEBAR, parseLayout, reduceSidebar } from "./sidebarState";

// Sidebar layout state (sidebarState.ts), restored from and saved to the host
// (app/sidebar_layout.py).
//
// The host returns this window's own layout after a page reload, else the last one any window
// saved, also across launches. Saves are debounced because a width drag changes the layout many
// times a second. The host uses the saved layout for the View menu's Show/Hide Sidebar item and
// for new windows. That menu item toggles the sidebar through onSidebarToggleRequested.

const SAVE_DELAY = 200;

export function useSidebarLayout() {
  const [state, dispatch] = useReducer(reduceSidebar, INITIAL_SIDEBAR);
  useEffect(() => {
    let live = true;
    const restore = (saved: unknown) => { if (live) dispatch({ type: "restore", layout: parseLayout(saved) }); };
    void window.desktop.getSidebarLayout().then(restore, () => restore(null));
    return () => { live = false; };
  }, []);

  const { restored, shown, width, editorWidth } = state;
  useEffect(() => {
    if (!restored) return;
    const timer = window.setTimeout(() => {
      void window.desktop.setSidebarLayout({ shown, width, editorWidth }).catch(() => {});
    }, SAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [restored, shown, width, editorWidth]);

  useEffect(() => window.desktop.onSidebarToggleRequested(() => dispatch({ type: "shown" })), []);

  const actions = useMemo(() => ({
    /** Show or hide. Toggles without an argument. */
    setShown: (shown?: boolean) => dispatch(shown === undefined ? { type: "shown" } : { type: "shown", shown }),
    setWidth: (width: number) => dispatch({ type: "width", width }),
    setEditorWidth: (width: number) => dispatch({ type: "editorWidth", width }),
  }), []);

  return { state, ...actions };
}
