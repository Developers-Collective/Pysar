import { useEffect, useState } from "react";
import type { Item } from "../core/menuState";

/** Return the host's menu titles and items as they change. */
export function useMenus(): Item[] {
  const [menus, setMenus] = useState<Item[]>([]);

  useEffect(() => {
    let active = true;

    // Answers can arrive out of order. Keep only the newest.
    let loads = 0;
    const load = (): void => {
      const asked = ++loads;
      void window.desktop.getMenu().then(items => {
        if (active && asked === loads) {
          setMenus(items.filter((item): item is Item => !item.separator));
        }
      });
    };
    load();
    const stopListening = window.desktop.onMenuChange(load);

    return () => {
      active = false;
      stopListening();
    };
  }, []);

  return menus;
}
