// The app menu on Windows and Linux, drawn by the page from the title bar's menu button.
// Items come from Python (pysar/ui/app/menus.py via gui_lib), the same ones macOS shows in its
// menu bar. The page draws them and reports the pick.
//
// Edit roles (Undo, Copy and so on) act on the focused text field. The browser handles their
// keys, and a menu pick goes to the field that had focus before the menu opened. Outside a
// field, Undo and Redo act on the archive and Copy and Paste on the selected sounds
// (usePasteCommands), matching gui_lib's macOS menu bar. Copy copies selected page text
// instead when there is some, like an error message.
import type { MenuItem, MenuPosition } from "../../shared/desktop";
import { selectAllSounds } from "../sounds/soundSelection";
import { isMac } from "../common";

export type Item = Exclude<MenuItem, { separator: true }>;

export interface ShownMenu {
  position: MenuPosition;
  items: MenuItem[];
}

// Roles the browser handles on page selections outside text fields too. Copy and Paste aren't
// here because outside a field they copy and paste sounds.
const PAGE_ROLES = new Set(["cut", "selectAll"]);
const TEXT_INPUTS = "textarea, input:not([type]), input[type=text], input[type=search], input[type=url], "
  + "input[type=email], input[type=tel], input[type=password], input[type=number]";

/** Whether an element takes typing and so has its own undo and clipboard keys */
export function isEditable(element: EventTarget | null): element is HTMLElement {
  return element instanceof HTMLElement && !(element as HTMLInputElement).disabled && !(element as HTMLInputElement).readOnly
    && (element.isContentEditable || element.matches(TEXT_INPUTS));
}

/** The focused element, looking inside open shadow roots like CodeMirror's.

    document.activeElement only sees the shadow host. gui_lib/web/chrome.js uses the same
    check for the macOS menu bar. */
function focusedElement(): Element | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

/** The selected page text inside the focused element, or anywhere if nothing has focus.

    Ignores selections left elsewhere after clicking something unselectable, like sound list
    rows. Matches gui_lib's check for the macOS menu bar. */
function selectedText(focused: Element | null): Range | null {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const here = !focused || focused === document.body || focused.contains(selection.anchorNode);
  return here ? selection.getRangeAt(0) : null;
}

// The last focus target outside the menu and its button (data-app-menu). Edit roles picked from
// the menu go there: a text field, or selected text for Copy. Also tracked on focusout, because
// clicking something unfocusable moves focus to the body without a focusin.
let textField: HTMLElement | null = null;
let textSelection: Range | null = null;
function track() {
  const focused = focusedElement();
  if (focused?.closest("[data-app-menu]")) return;
  textField = isEditable(focused) ? focused : null;
  textSelection = textField ? null : selectedText(focused)?.cloneRange() ?? null;
}
document.addEventListener("focusin", track, true);
// The new focus target is only known after focusout returns
document.addEventListener("focusout", () => setTimeout(track), true);
document.addEventListener("selectionchange", track);

let shown: ShownMenu | null = null;
let closed: (() => void) | null = null;
// Bumped on each request and close. Items arriving after a bump are dropped.
let request = 0;
const listeners = new Set<() => void>();

function changed() {
  for (const listener of listeners) listener();
}

/** Shows the menu at position for AppMenu to draw. Resolves once it's closed. No-op on macOS. */
export async function showAppMenu(position: MenuPosition): Promise<void> {
  closeAppMenu();
  if (isMac()) return;
  const asked = request;
  const items = await window.desktop.getMenu();
  if (asked !== request || !items.length) return;
  return new Promise((resolve) => {
    shown = { position, items };
    closed = resolve;
    changed();
  });
}

/** Closes the menu and runs picked, if given */
export function closeAppMenu(picked?: Item) {
  request++;
  if (!shown) return;
  const resolve = closed;
  shown = null;
  closed = null;
  changed();
  resolve?.();
  if (!picked) return;
  const { role } = picked;
  const field = textField?.isConnected ? textField : null;
  const text = role === "copy" && !field && textSelection && !textSelection.collapsed ? textSelection : null;
  if (role && (field || text || PAGE_ROLES.has(role))) {
    // Wait until the menu is gone and focus is back on its button
    requestAnimationFrame(() => setTimeout(() => {
      field?.focus();
      // Restore the selection in case opening the menu cleared it
      if (text) {
        document.getSelection()?.removeAllRanges();
        document.getSelection()?.addRange(text);
      }
      // Select All outside a text field selects the visible list's sounds, if any
      if (!field && role === "selectAll" && selectAllSounds()) return;
      void perform(role, field);
    }));
  }
  else void window.desktop.runMenuItem(picked.id).catch(console.error);
}

/** Whether the browser handles the item's shortcut itself.

    True for edit roles in a focused text field, cut and select all anywhere, and copy with
    page text selected. Otherwise the app's item runs. */
export function browserDoes(item: Item): boolean {
  const focused = focusedElement();
  return Boolean(item.role) && (isEditable(focused) || PAGE_ROLES.has(item.role!)
    || (item.role === "copy" && selectedText(focused) !== null));
}

/** Minimum gap between page menus and the window edges, in px */
export const MENU_MARGIN = 6;

// Other menus closePageMenus closes, like TabMenu
const closers = new Set<() => void>();

/** Clamps a menu's position to keep MENU_MARGIN from the window edges */
export function withinWindow(x: number, y: number, width: number, height: number) {
  return {
    x: Math.max(MENU_MARGIN, Math.min(x, innerWidth - MENU_MARGIN - width)),
    y: Math.max(MENU_MARGIN, Math.min(y, innerHeight - MENU_MARGIN - height)),
  };
}

/** Handles arrow keys, Home and End in a menu. Returns whether key was one of them. */
export function moveMenuFocus(items: HTMLElement[], key: string): boolean {
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = key === "ArrowDown" ? (index + 1) % items.length : key === "ArrowUp" ? (index - 1 + items.length) % items.length
    : key === "Home" ? 0 : key === "End" ? items.length - 1 : null;
  if (next === null) return false;
  items[next]?.focus();
  return true;
}

/** Closes the app menu and tab menus before something opens over them, like the paste sheet */
export function closePageMenus() {
  closeAppMenu();
  for (const close of closers) close();
}

/** Registers a menu for closePageMenus. Returns the unregister function. */
export function onClosePageMenus(close: () => void) {
  closers.add(close);
  return () => { closers.delete(close); };
}

async function perform(role: string, field: HTMLElement | null) {
  // Editors with their own history (CodeMirror) listen for beforeinput historyUndo and
  // historyRedo. execCommand doesn't send those. Send one first and stop if it was handled.
  if (field && (role === "undo" || role === "redo")) {
    const history = new InputEvent("beforeinput", { inputType: role === "undo" ? "historyUndo" : "historyRedo", bubbles: true, cancelable: true, composed: true });
    if (!field.dispatchEvent(history)) return;
  }
  if (role !== "paste") {
    document.execCommand(role);
    return;
  }
  if (document.execCommand("paste")) return;
  // Chromium (WebView2) only allows paste through the clipboard API. It may prompt.
  const text = await navigator.clipboard?.readText().catch(() => null);
  if (text) document.execCommand("insertText", false, text);
}

export function subscribeAppMenu(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getAppMenu = () => shown;

/** The item whose shortcut (like Ctrl+Shift+S) matches event */
export function shortcutItem(items: MenuItem[], event: KeyboardEvent): Item | null {
  for (const item of items) {
    if (item.separator) continue;
    if (item.shortcut && matches(item.shortcut, event)) return item;
    const inner = item.items && shortcutItem(item.items, event);
    if (inner) return inner;
  }
  return null;
}

function matches(shortcut: string, event: KeyboardEvent) {
  const modifiers = shortcut.split("+");
  const key = modifiers.pop()!;
  return event.ctrlKey === modifiers.includes("Ctrl") && event.shiftKey === modifiers.includes("Shift")
    && event.altKey === modifiers.includes("Alt") && !event.metaKey && event.key.toLowerCase() === key.toLowerCase();
}
