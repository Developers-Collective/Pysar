import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { MenuItem } from "../../shared/desktop";
import { SmallChevronRightIcon } from "../icons";
import { browserDoes, closeAppMenu, getAppMenu, moveMenuFocus, onClosePageMenus, shortcutItem, subscribeAppMenu, withinWindow, MENU_MARGIN, type Item as PageItem } from "./menuState";
import { isMac } from "../common";
import styles from "./AppMenu.module.css";

// px a submenu overlaps its item
const OVERLAP = 4;

/** The page-drawn app menu and its shortcuts on Windows and Linux. Renders nothing on macOS. */
export function AppMenu() {
  return isMac() ? null : <PageMenu />;
}

function PageMenu() {
  const menu = useSyncExternalStore(subscribeAppMenu, getAppMenu);
  const layer = useRef<HTMLDialogElement>(null);
  useMenuShortcuts();

  // A modal <dialog> covers the window. The page is inert while it's open, a click outside
  // closes it, and gui_lib won't start a window drag from the title bar underneath.
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    if (menu && !element.open) element.showModal();
    if (!menu && element.open) element.close();
  }, [menu]);
  // closePageMenus closes it synchronously, before the new dialog opens
  useEffect(() => onClosePageMenus(() => layer.current?.close()), []);

  return (
    <dialog
      ref={layer}
      className={styles.layer}
      aria-label="Application menu"
      data-app-menu
      onCancel={(event) => { event.preventDefault(); closeAppMenu(); }}
      onClick={(event) => { if (event.target === event.currentTarget) closeAppMenu(); }}
    >
      {menu && <Menu items={menu.items} x={menu.position.x} y={menu.position.y} label="Application menu" />}
    </dialog>
  );
}

interface MenuProps {
  items: MenuItem[];
  x: number;
  y: number;
  label: string;
  /** A submenu's right edge if it must flip left of its item for lack of room */
  flipX?: number;
  /** Focus the first item on open. True when opened by keyboard. */
  focus?: boolean;
  /** Submenus only: returns focus to the parent item */
  onLeave?(): void;
}

function Menu({ items, x, y, label, flipX, focus = true, onLeave }: MenuProps) {
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ x, y });
  const [open, setOpen] = useState<{ id: string; focus: boolean } | null>(null);
  const enabled = () => [...list.current?.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]:not([aria-disabled="true"])') ?? []];

  // Keep it inside the window. A submenu flips left, anything else shifts.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const { width, height } = element.getBoundingClientRect();
    let left = x;
    if (left + width > innerWidth - MENU_MARGIN && flipX !== undefined && flipX - width >= MENU_MARGIN) left = flipX - width;
    setPlace(withinWindow(left, y, width, height));
    if (focus) enabled()[0]?.focus();
  }, [x, y, flipX, focus]);

  function onKeyDown(event: ReactKeyboardEvent) {
    const item = items.find((entry) => !entry.separator && entry.id === (document.activeElement as HTMLElement)?.dataset.id);
    const handled = moveMenuFocus(enabled(), event.key) || (() => {
      switch (event.key) {
        case "ArrowRight":
          if (item && !item.separator && item.items && item.enabled) setOpen({ id: item.id, focus: true });
          return true;
        case "Enter":
        case " ":
          if (item && !item.separator && item.enabled) {
            if (item.items) setOpen({ id: item.id, focus: true });
            else closeAppMenu(item);
          }
          return true;
        case "ArrowLeft":
          onLeave?.();
          return true;
        case "Escape":
          if (onLeave) onLeave();
          else closeAppMenu();
          return true;
        case "Tab":
          closeAppMenu();
          return true;
        default:
          return false;
      }
    })();
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  return (
    <div ref={list} className={styles.menu} role="menu" aria-label={label} style={{ left: place.x, top: place.y }} onKeyDown={onKeyDown}>
      {items.map((item, index) => item.separator
        ? <div key={`separator-${index}`} className={styles.separator} role="separator" />
        : <Item key={item.id} item={item} open={open?.id === item.id ? open : null} setOpen={setOpen} />)}
    </div>
  );
}

interface ItemProps {
  item: PageItem;
  open: { id: string; focus: boolean } | null;
  setOpen(open: { id: string; focus: boolean } | null): void;
}

function Item({ item, open, setOpen }: ItemProps) {
  const button = useRef<HTMLButtonElement>(null);
  const submenu = item.items !== undefined;
  const bounds = open ? button.current?.getBoundingClientRect() : undefined;

  function activate(fromKeyboard: boolean) {
    if (!item.enabled) return;
    if (submenu) setOpen(open ? null : { id: item.id, focus: fromKeyboard });
    else closeAppMenu(item);
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        role="menuitem"
        className={styles.item}
        data-id={item.id}
        tabIndex={-1}
        aria-disabled={!item.enabled || undefined}
        aria-haspopup={submenu ? "menu" : undefined}
        aria-expanded={submenu ? Boolean(open) : undefined}
        onPointerEnter={() => {
          if (!item.enabled) return;
          button.current?.focus();
          setOpen(submenu ? { id: item.id, focus: false } : null);
        }}
        onClick={(event) => activate(event.detail === 0)}
      >
        <span className={styles.title}>{item.title}</span>
        {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
        {submenu && <SmallChevronRightIcon className={styles.arrow} />}
      </button>
      {open && bounds && item.items && (
        <Menu items={item.items} x={bounds.right - OVERLAP} y={bounds.top - OVERLAP - 1} flipX={bounds.left + OVERLAP}
          label={item.title} focus={open.focus} onLeave={() => { setOpen(null); button.current?.focus(); }} />
      )}
    </>
  );
}

/** Handles the menu's shortcuts, like Ctrl+O */
function useMenuShortcuts() {
  useEffect(() => {
    let items: MenuItem[] = [];
    let active = true;
    // Answers can arrive out of order. Keep only the newest.
    let loads = 0;
    const load = () => {
      const asked = ++loads;
      void window.desktop.getMenu().then((menu) => { if (active && asked === loads) items = menu; });
    };
    load();
    const stopListening = window.desktop.onMenuChange(load);
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const item = shortcutItem(items, event);
      // In a text field the browser handles keys like Ctrl+Z and Ctrl+C. Elsewhere the app's
      // item runs, like Ctrl+C copying sounds.
      if (!item || browserDoes(item)) return;
      event.preventDefault();
      // Ignore key repeat
      if (event.repeat) return;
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
