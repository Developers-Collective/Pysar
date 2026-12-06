// Windows and Linux render the app menu in the page from the host's menu items.
// macOS uses the same items in its native menu bar. Page menus, like context
// menus, share the window placement and keyboard focus helpers here.

import type { MenuItem, MenuPosition } from "../../shared/desktop";
import { isMac } from "./common";
import { rovingIndex } from "./workspace/navLayout";
import { selectAllSounds } from "./workspace/soundSelection";

export type Item = Exclude<MenuItem, { separator: true }>;

/** Open app or menu-bar dropdown with its anchor position and items. */
export interface ShownMenu {
  position: MenuPosition;
  items: MenuItem[];

  /** Present when one of the title bar's menus is open. */
  bar?: MenuBarLink;
}

/** Callbacks linking an open dropdown back to the title bar's menu strip. */
export interface MenuBarLink {
  index: number;

  /** True when opened from the keyboard so the first item receives focus. */
  keyboard: boolean;

  /** Index of the bar menu at (x, y), or null when outside the strip. */
  menuAt(x: number, y: number): number | null;
  open(index: number, keyboard: boolean): void;
  step(by: 1 | -1): void;
  escaped(): void;
}

/** Minimum gap between page menus and the window edges in CSS px. */
export const MENU_MARGIN = 6;

/** Available window area in CSS px. */
export interface Viewport {
  width: number;
  height: number;
}

/**
 * Return the top-left corner nearest to (x, y) at which a menu of this size
 * fits in the viewport. The menu keeps MENU_MARGIN from each edge.
 */
export function withinWindow(
  x: number,
  y: number,
  width: number,
  height: number,
  viewport: Viewport = { width: innerWidth, height: innerHeight },
): { x: number; y: number } {
  return {
    x: Math.max(MENU_MARGIN, Math.min(x, viewport.width - MENU_MARGIN - width)),
    y: Math.max(MENU_MARGIN, Math.min(y, viewport.height - MENU_MARGIN - height)),
  };
}

// Edit roles the browser can handle outside text inputs when page text is
// selected. Copy and Paste are excluded because outside an input they act on
// selected sounds instead.
const PAGE_ROLES = new Set(["cut", "selectAll"]);

const TEXT_INPUTS =
  "textarea, input:not([type]), input[type=text], input[type=search], input[type=url], " +
  "input[type=email], input[type=tel], input[type=password], input[type=number]";

/** Return whether typing in element would change its text. */
export function isEditable(element: EventTarget | null): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    !(element as HTMLInputElement).disabled &&
    !(element as HTMLInputElement).readOnly &&
    (element.isContentEditable || element.matches(TEXT_INPUTS))
  );
}

function focusedElement(): Element | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) {
    element = element.shadowRoot.activeElement;
  }

  return element;
}

function selectedText(focused: Element | null): Range | null {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) {
    return null;
  }

  const here = !focused || focused === document.body || focused.contains(selection.anchorNode);

  return here ? selection.getRangeAt(0) : null;
}

let textField: HTMLElement | null = null;
let textSelection: Range | null = null;

function track(): void {
  const focused = focusedElement();
  if (focused?.closest("[data-app-menu]")) {
    return;
  }

  textField = isEditable(focused) ? focused : null;
  textSelection = textField ? null : (selectedText(focused)?.cloneRange() ?? null);
}

if (typeof document !== "undefined") {
  document.addEventListener("focusin", track, true);

  // Wait past focusout so document.activeElement points at the next target.
  document.addEventListener("focusout", () => setTimeout(track), true);
  document.addEventListener("selectionchange", track);
}

let shown: ShownMenu | null = null;
let closed: (() => void) | null = null;

// Incremented on every open/dismiss so late host replies from superseded opens
// are ignored.
let request = 0;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Open the application menu at position and resolve once it closes. */
export async function showAppMenu(position: MenuPosition): Promise<void> {
  dismiss();
  if (isMac()) {
    return;
  }

  const asked = request;
  const items = await window.desktop.getMenu();
  if (asked !== request || !items.length) {
    return;
  }

  return new Promise(resolve => {
    shown = { position, items };
    closed = resolve;
    changed();
  });
}

/** Open a title-bar menu dropdown on Windows and Linux (no-op on macOS). */
export function showBarMenu(position: MenuPosition, items: MenuItem[], bar: MenuBarLink): void {
  dismiss();
  if (isMac() || !items.length) {
    return;
  }

  shown = { position, items, bar };
  changed();
}

function dismiss(): void {
  request++;
  if (!shown) {
    return;
  }

  const resolve = closed;
  shown = null;
  closed = null;
  changed();
  resolve?.();
}

/** Close any open app menu and execute picked if given. */
export function closeAppMenu(picked?: Item): void {
  dismiss();
  if (!picked) {
    return;
  }

  const { role } = picked;
  const field = textField?.isConnected ? textField : null;
  const text = role === "copy" && !field && textSelection && !textSelection.collapsed ? textSelection : null;

  if (role && (field || text || PAGE_ROLES.has(role))) {
    // Wait a frame so focus returns from the menu before running edit roles.
    requestAnimationFrame(() =>
      setTimeout(() => {
        field?.focus();

        if (text) {
          document.getSelection()?.removeAllRanges();
          document.getSelection()?.addRange(text);
        }

        if (!field && role === "selectAll" && selectAllSounds()) {
          return;
        }

        void perform(role, field);
      }),
    );
    return;
  }

  void window.desktop.runMenuItem(picked.id).catch(console.error);
}

/** Return true when the browser handles item's shortcut natively. */
export function browserDoes(item: Item): boolean {
  const { role } = item;
  if (!role) {
    return false;
  }

  const focused = focusedElement();

  return isEditable(focused) || PAGE_ROLES.has(role) || (role === "copy" && selectedText(focused) !== null);
}

const closers = new Set<() => void>();

/**
 * Move focus between menu items with the arrow keys, Home and End. Any other
 * key returns false and leaves the focus alone.
 */
export function moveMenuFocus(items: HTMLElement[], key: string): boolean {
  const current = items.findIndex(item => item === document.activeElement);
  const next = rovingIndex(items.length, current, key);
  if (next === null) {
    return false;
  }

  items[next]?.focus();

  return true;
}

/** Close the app menu and every open page menu, like a context menu. */
export function closePageMenus(): void {
  closeAppMenu();
  for (const close of closers) {
    close();
  }
}

/** Call close whenever closePageMenus runs. Return an unsubscribe function. */
export function onClosePageMenus(close: () => void): () => void {
  closers.add(close);

  return () => {
    closers.delete(close);
  };
}

async function perform(role: string, field: HTMLElement | null): Promise<void> {
  // CodeMirror and other custom editors listen for beforeinput history events
  // because document.execCommand does not dispatch them.
  if (field && (role === "undo" || role === "redo")) {
    const history = new InputEvent("beforeinput", {
      inputType: role === "undo" ? "historyUndo" : "historyRedo",
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    if (!field.dispatchEvent(history)) {
      return;
    }
  }

  if (role !== "paste") {
    document.execCommand(role);
    return;
  }

  if (document.execCommand("paste")) {
    return;
  }

  // WebView2 blocks execCommand("paste") and requires the async Clipboard API.
  const text = await navigator.clipboard?.readText().catch(() => null);
  if (text) {
    document.execCommand("insertText", false, text);
  }
}

export function subscribeAppMenu(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export const getAppMenu = () => shown;

/** Find the menu item matching event's shortcut (such as "Ctrl+Shift+S"). */
export function shortcutItem(items: MenuItem[], event: KeyboardEvent): Item | null {
  for (const item of items) {
    if (item.separator) {
      continue;
    }

    if (item.shortcut && matches(item.shortcut, event)) {
      return item;
    }

    const inner = item.items && shortcutItem(item.items, event);
    if (inner) {
      return inner;
    }
  }

  return null;
}

function matches(shortcut: string, event: KeyboardEvent): boolean {
  const modifiers = shortcut.split("+");
  const key = modifiers.pop()!;

  return (
    event.ctrlKey === modifiers.includes("Ctrl") &&
    event.shiftKey === modifiers.includes("Shift") &&
    event.altKey === modifiers.includes("Alt") &&
    !event.metaKey &&
    event.key.toLowerCase() === key.toLowerCase()
  );
}
