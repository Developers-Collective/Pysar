// Focus and keyboard actions shared by menu titles and their modal menus.
// Long-lived listeners read current menus and layout through refs.

import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import type { MenuItem } from "../../shared/desktop";
import { closeAppMenu, type Item, type MenuBarLink, showBarMenu } from "../core/menuState";
import { type MenuLayout, mnemonicsOf } from "./menuModel";

interface CurrentMenus {
  menus: Item[];
  layout: MenuLayout;
}

interface MenuEventContext {
  bar: RefObject<HTMLDivElement | null>;
  state: RefObject<CurrentMenus>;
  previous: RefObject<HTMLElement | null>;
  escaped: RefObject<boolean>;
  setKeyboard(active: boolean): void;
}

interface MenuBarEvents {
  order(): number[];
  leave(): void;
  focusTitle(index: number): void;
  mnemonicIndex(event: KeyboardEvent | ReactKeyboardEvent): number | null;
  openMenu(index: number, fromKeyboard: boolean): void;
  onKeyDown(event: ReactKeyboardEvent): void;
}

/**
 * Return focus and keyboard handlers for the menu bar and its open menu.
 *
 * Listeners may keep these handlers across renders. Each handler reads the
 * latest menus and layout from session.state.
 */
export function menuBarEvents(session: MenuEventContext): MenuBarEvents {
  return {
    order: () => order(session),
    leave: () => leave(session),
    focusTitle: index => focusTitle(session, index),
    mnemonicIndex: event => mnemonicIndex(session, event),
    openMenu: (index, fromKeyboard) => openMenu(session, index, fromKeyboard),
    onKeyDown: event => onKeyDown(session, event),
  };
}

// More uses the index immediately after the last menu.
function overflowIndex(session: MenuEventContext): number {
  return session.state.current.menus.length;
}

function button(session: MenuEventContext, index: number): HTMLElement | null {
  return session.bar.current?.querySelector<HTMLElement>(`[data-menu="${index}"]`) ?? null;
}

function itemsOf(session: MenuEventContext, index: number): MenuItem[] {
  const { menus, layout } = session.state.current;
  if (index === overflowIndex(session)) {
    return menus.slice(layout.shown);
  }

  return menus[index]?.items ?? [];
}

// Focus follows title order and ends at More. A hamburger is the only stop.
function order(session: MenuEventContext): number[] {
  const { shown, overflow } = session.state.current.layout;
  const indexes = Array.from({ length: shown }, (_, index) => index);

  return overflow === "none" ? indexes : [...indexes, overflowIndex(session)];
}

function remember(session: MenuEventContext): void {
  const { previous } = session;

  const focused = document.activeElement as HTMLElement | null;
  if (focused && !focused.closest("[data-app-menu]")) {
    previous.current = focused;
  }
}

function focusTitle(session: MenuEventContext, index: number): void {
  const { setKeyboard } = session;

  remember(session);
  setKeyboard(true);
  button(session, index)?.focus();
}

function leave(session: MenuEventContext): void {
  const { setKeyboard, previous, bar } = session;

  setKeyboard(false);

  const back = previous.current;
  previous.current = null;
  if (back?.isConnected && back !== document.body) {
    back.focus();
  } else if (bar.current?.contains(document.activeElement)) {
    (document.activeElement as HTMLElement).blur();
  }
}

function openMenu(session: MenuEventContext, index: number, fromKeyboard: boolean): void {
  const { state, bar, setKeyboard } = session;

  const menu = index === overflowIndex(session) ? null : state.current.menus[index];

  // A menu without items is an action of its own.
  if (menu && !menu.items) {
    if (!menu.enabled) {
      return;
    }

    closeAppMenu(menu);
    leave(session);
    return;
  }

  const title = button(session, index);
  if (!title) {
    return;
  }

  remember(session);
  setKeyboard(fromKeyboard);

  // The dialog gives the focus back to the title when it closes.
  if (fromKeyboard) {
    title.focus();
  }

  // Open the menu below the whole title bar, not just below its title.
  const bounds = title.getBoundingClientRect();
  const header = bar.current?.closest("header");
  const top = header?.getBoundingClientRect().bottom ?? bounds.bottom;
  showBarMenu({ x: bounds.left, y: top }, itemsOf(session, index), link(session, index, fromKeyboard));
}

function link(session: MenuEventContext, index: number, fromKeyboard: boolean): MenuBarLink {
  const { escaped } = session;

  return {
    index,
    keyboard: fromKeyboard,
    menuAt(x, y) {
      for (const each of order(session)) {
        const bounds = button(session, each)?.getBoundingClientRect();
        if (bounds && x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom) {
          return each;
        }
      }

      return null;
    },
    open: (next, keyboard) => openMenu(session, next, keyboard),
    step(by) {
      const indexes = order(session);
      const at = indexes.indexOf(index);
      const next = indexes[(at + by + indexes.length) % indexes.length]!;
      openMenu(session, next, true);
    },
    escaped() {
      escaped.current = true;

      // Focus the title once the dialog has closed and handed the focus back.
      requestAnimationFrame(() => focusTitle(session, index));
    },
  };
}

// Use the typed letter. If Alt changed it to a symbol, use the key code.
function mnemonicLetter(event: KeyboardEvent | ReactKeyboardEvent): string | null {
  const typed = event.key.toLowerCase();
  if (/^[a-z0-9]$/.test(typed)) {
    return typed;
  }

  if (/^Key[A-Z]$/.test(event.code)) {
    return event.code.slice(3).toLowerCase();
  }

  return null;
}

// Return the index of the title that the pressed mnemonic opens, or null if
// no title has that mnemonic.
function mnemonicIndex(session: MenuEventContext, event: KeyboardEvent | ReactKeyboardEvent): number | null {
  const letter = mnemonicLetter(event);
  if (letter === null) {
    return null;
  }

  const index = mnemonicsOf(session.state.current.menus).findIndex(mnemonic => mnemonic?.letter === letter);
  if (index < 0) {
    return null;
  }

  const shown = order(session);
  if (shown.includes(index)) {
    return index;
  }

  // A hidden title's mnemonic opens More instead of the hidden menu.
  const more = overflowIndex(session);

  return shown.includes(more) ? more : null;
}

function onKeyDown(session: MenuEventContext, event: ReactKeyboardEvent): void {
  const indexes = order(session);
  const focused = (document.activeElement as HTMLElement)?.dataset.menu;
  const at = indexes.indexOf(Number(focused));
  if (at < 0) {
    return;
  }

  switch (event.key) {
    case "ArrowLeft":
    case "ArrowRight": {
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = indexes[(at + step + indexes.length) % indexes.length]!;
      focusTitle(session, next);
      break;
    }
    case "ArrowDown":
    case "ArrowUp":
    case "Enter":
    case " ":
      openMenu(session, indexes[at]!, true);
      break;
    case "Escape":
    case "Tab":
      leave(session);
      break;
    default: {
      if (event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }

      const index = mnemonicIndex(session, event);
      if (index === null) {
        return;
      }

      openMenu(session, index, true);
    }
  }

  event.preventDefault();
  event.stopPropagation();
}
