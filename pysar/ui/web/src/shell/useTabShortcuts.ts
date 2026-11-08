import { useEffect, useRef } from "react";
import { isMac } from "../common";

/** Next and previous tab on macOS: Ctrl+Tab, Ctrl+Shift+Tab, ⌘⇧] and ⌘⇧[.

    A menu item has only one shortcut, and AppKit may not match a shifted bracket. The page
    gets the keys first and handles all of them. Elsewhere the page menu's shortcuts do this. */
export function useTabShortcuts(tabs: readonly { id: string }[], activeId: string | null, select: (id: string) => void) {
  const current = useRef({ tabs, activeId, select });
  current.current = { tabs, activeId, select };

  useEffect(() => {
    if (!isMac()) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey) return;
      let step = 0;
      if (event.key === "Tab" && event.ctrlKey && !event.metaKey) step = event.shiftKey ? -1 : 1;
      else if (event.metaKey && event.shiftKey && !event.ctrlKey) {
        if (event.code === "BracketRight" || event.key === "]" || event.key === "}") step = 1;
        else if (event.code === "BracketLeft" || event.key === "[" || event.key === "{") step = -1;
      }
      if (!step) return;
      event.preventDefault();
      const { tabs, activeId, select } = current.current;
      if (tabs.length < 2) return;
      const index = Math.max(0, tabs.findIndex(tab => tab.id === activeId));
      const next = tabs[(index + step + tabs.length) % tabs.length];
      if (next) select(next.id);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
