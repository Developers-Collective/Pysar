// Layout and access letters for the title bar's menus. Callers measure the
// title widths, so nothing here reads the DOM.

import type { Item } from "../core/menuState";

// More button width in px. Keep in sync with .more in MenuBar.module.css.
const MORE_WIDTH = 30;

/** Title count and overflow button, like { shown: 3, overflow: "more" }. */
export interface MenuLayout {
  /** Number of menus shown as titles before the overflow control. */
  shown: number;
  overflow: "none" | "more" | "hamburger";
}

/** Access letter of a menu and its position in the title. */
export interface Mnemonic {
  letter: string;
  at: number;
}

/**
 * Assign each menu the first unused letter or digit in its title.
 *
 * File gets { letter: "f", at: 0 }. A menu gets null if all its letters and
 * digits are already used by earlier menus.
 */
export function mnemonicsOf(menus: Item[]): (Mnemonic | null)[] {
  const taken = new Set<string>();

  return menus.map(menu => {
    for (let at = 0; at < menu.title.length; at++) {
      const letter = menu.title[at]!.toLowerCase();
      if (!/[a-z0-9]/.test(letter) || taken.has(letter)) {
        continue;
      }

      taken.add(letter);
      return { letter, at };
    }

    return null;
  });
}

/**
 * Return the title count and overflow button that fit the available width.
 *
 * Pass title widths and available space in px. A crowded bar uses a hamburger.
 */
export function fitMenus(widths: readonly number[], available: number): MenuLayout {
  if (!widths.length) {
    return { shown: 0, overflow: "none" };
  }

  let used = 0;
  let shown = 0;
  while (shown < widths.length && used + widths[shown]! <= available) {
    used += widths[shown++]!;
  }

  // Titles that don't fit move to More. Make room for its button.
  if (shown < widths.length) {
    while (shown > 0 && used + MORE_WIDTH > available) {
      used -= widths[--shown]!;
    }
  }

  // Collapse the bar when too few titles fit beside More.
  if (shown - 1 <= widths.length / 4) {
    return { shown: 0, overflow: "hamburger" };
  }

  return { shown, overflow: shown < widths.length ? "more" : "none" };
}
