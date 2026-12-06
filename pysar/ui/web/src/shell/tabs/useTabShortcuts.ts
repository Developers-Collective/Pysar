import { useEffect, useRef } from "react";
import { isMac } from "../../core/common";

/**
 * Handle next and previous tab shortcuts on macOS.
 *
 * Support Ctrl+Tab, Ctrl+Shift+Tab and the macOS keys Cmd+Shift+] and
 * Cmd+Shift+[. A native menu item has only one shortcut. AppKit may miss
 * shifted brackets. The page receives the keys first and handles all these
 * combinations. Other platforms use the page menu's shortcuts.
 */
export function useTabShortcuts(
  tabs: readonly { id: string }[],
  activeId: string | null,
  select: (id: string) => void,
): void {
  // The listener is registered once and reads the latest tabs through this ref.
  const latest = useRef({ tabs, activeId, select });
  latest.current = { tabs, activeId, select };

  useEffect(() => {
    if (!isMac()) {
      return;
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing || event.altKey) {
        return;
      }

      const step = tabStep(event);
      if (!step) {
        return;
      }

      event.preventDefault();
      const { tabs, activeId, select } = latest.current;
      if (tabs.length < 2) {
        return;
      }

      // Without an active tab, step from the first one.
      const active = tabs.findIndex(tab => tab.id === activeId);
      const from = Math.max(0, active);
      const next = tabs[(from + step + tabs.length) % tabs.length];
      if (next) {
        select(next.id);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

/** Return 1 for the next tab, -1 for the previous tab or 0 for other keys. */
function tabStep(event: KeyboardEvent): number {
  if (event.key === "Tab" && event.ctrlKey && !event.metaKey) {
    return event.shiftKey ? -1 : 1;
  }

  if (!event.metaKey || !event.shiftKey || event.ctrlKey) {
    return 0;
  }

  if (event.code === "BracketRight" || event.key === "]" || event.key === "}") {
    return 1;
  }

  if (event.code === "BracketLeft" || event.key === "[" || event.key === "{") {
    return -1;
  }

  return 0;
}
