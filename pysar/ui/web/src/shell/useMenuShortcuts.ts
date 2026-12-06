import { useEffect } from "react";
import type { MenuItem } from "../../shared/desktop";
import { currentPlatform, shownOnlyShortcuts } from "../core/commands/commandTable";
import { browserDoes, closeAppMenu, shortcutItem } from "../core/menuState";

/**
 * Run menu commands for shortcuts such as Ctrl+O.
 *
 * Shortcuts listed by shownOnlyShortcuts belong to other handlers. For example,
 * the focused view handles Rename's F2 key.
 */
export function useMenuShortcuts(): void {
  useEffect(() => {
    const shownOnly = shownOnlyShortcuts(currentPlatform());
    let items: MenuItem[] = [];
    let active = true;

    // Answers can arrive out of order. Keep only the newest.
    let loads = 0;
    const load = (): void => {
      const asked = ++loads;
      void window.desktop.getMenu().then(menu => {
        if (active && asked === loads) {
          items = menu;
        }
      });
    };

    load();
    const stopListening = window.desktop.onMenuChange(load);

    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }

      const item = shortcutItem(items, event);

      // In a text field the browser handles keys like Ctrl+Z and Ctrl+C.
      // Elsewhere the app's menu command runs, such as Ctrl+C copying sounds.
      if (!item || shownOnly.has(item.shortcut ?? "") || browserDoes(item)) {
        return;
      }

      event.preventDefault();

      // Holding the key down runs the command once.
      if (event.repeat) {
        return;
      }

      closeAppMenu();
      void window.desktop.runMenuItem(item.id).catch(console.error);
    }

    window.addEventListener("keydown", onKeyDown);

    return () => {
      active = false;
      stopListening();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
