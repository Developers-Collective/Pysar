import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { MenuItem } from "../../shared/desktop";
import { isMac } from "../core/common";
import {
  closeAppMenu,
  getAppMenu,
  MENU_MARGIN,
  type MenuBarLink,
  moveMenuFocus,
  onClosePageMenus,
  type Item as PageItem,
  subscribeAppMenu,
  withinWindow,
} from "../core/menuState";
import { SmallChevronRightIcon } from "../ui/icons";
import styles from "../ui/menus/Menu.module.css";
import { useMenuShortcuts } from "./useMenuShortcuts";

// Overlap in px between a submenu and its parent item.
const OVERLAP = 4;

// Chromium sends a pointer move when the menu layer opens under the pointer.
// Ignore that event unless the pointer moved. Otherwise the menu would switch
// to whichever title happens to be under the pointer.
let pointer = { x: NaN, y: NaN };
let pointerMoved = false;
document.addEventListener(
  "pointermove",
  event => {
    pointerMoved = event.clientX !== pointer.x || event.clientY !== pointer.y;
    pointer = { x: event.clientX, y: event.clientY };
  },
  true,
);

/** Show the app menu and handle its shortcuts on Windows and Linux. */
export function AppMenu(): ReactElement | null {
  return isMac() ? null : <PageMenu />;
}

function PageMenu(): ReactElement {
  const menu = useSyncExternalStore(subscribeAppMenu, getAppMenu);
  const layer = useRef<HTMLDialogElement>(null);
  useMenuShortcuts();

  // The modal dialog makes the page inert and catches clicks outside the menu.
  // It also stops gui_lib from dragging the title bar beneath the menu. A menu
  // opened with the mouse starts without a highlighted item.
  const rootFocus: Focus = menu?.bar && !menu.bar.keyboard ? "list" : "first";
  useEffect(() => {
    const element = layer.current;
    if (!element) {
      return;
    }

    if (menu && !element.open) {
      element.showModal();

      // Menu could not set focus while the dialog was closed. Apply its
      // requested focus now to replace showModal's default focus.
      focusMenu(element.querySelector<HTMLElement>('[role="menu"]'), rootFocus);
    }

    if (!menu && element.open) {
      element.close();
    }
  }, [menu]);

  // Close this dialog synchronously before another page dialog opens.
  useEffect(() => {
    return onClosePageMenus(() => layer.current?.close());
  }, []);

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    event.preventDefault();
    closeAppMenu();
  };

  // The menu bar's titles are under this layer. Pressing another title opens
  // its menu. Pressing the open menu's title closes the menu.
  const onPointerDown = (event: PointerEvent<HTMLDialogElement>): void => {
    if (event.target !== event.currentTarget) {
      return;
    }

    event.preventDefault();

    const bar = menu?.bar;
    const index = bar?.menuAt(event.clientX, event.clientY) ?? null;
    if (bar && index !== null && index !== bar.index) {
      bar.open(index, false);
    } else {
      closeAppMenu();
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLDialogElement>): void => {
    const bar = menu?.bar;
    if (!bar || !pointerMoved || event.target !== event.currentTarget) {
      return;
    }

    const index = bar.menuAt(event.clientX, event.clientY);
    if (index !== null && index !== bar.index) {
      bar.open(index, false);
    }
  };

  return (
    <dialog
      ref={layer}
      className={styles.layer}
      aria-label="Application menu"
      data-app-menu
      onCancel={onCancel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
    >
      {menu && (
        <Menu
          key={menu.bar?.index ?? "menu"}
          items={menu.items}
          x={menu.position.x}
          y={menu.position.y}
          label="Application menu"
          focus={rootFocus}
          bar={menu.bar}
        />
      )}
    </dialog>
  );
}

/** Initial focus target: the first item, the menu itself or neither. */
type Focus = "first" | "list" | "none";

/** The open submenu, and whether its first item takes the keyboard focus. */
interface OpenSubmenu {
  id: string;
  focus: boolean;
}

function enabledItems(list: HTMLElement | null): HTMLElement[] {
  const selector = ':scope > [role="menuitem"]:not([aria-disabled="true"])';

  return [...(list?.querySelectorAll<HTMLElement>(selector) ?? [])];
}

function focusMenu(list: HTMLElement | null, focus: Focus): void {
  if (!list || focus === "none") {
    return;
  }

  const first = focus === "first" ? enabledItems(list)[0] : undefined;
  (first ?? list).focus();
}

interface MenuProps {
  items: MenuItem[];
  x: number;
  y: number;
  label: string;

  /** The submenu's right edge in px when it must open left of its item. */
  flipX?: number;
  focus: Focus;

  /** Return focus from a submenu to its parent item. */
  onLeave?(): void;

  /** Originating menu bar, used to navigate between its menus. */
  bar?: MenuBarLink;
}

function Menu({ items, x, y, label, flipX, focus, onLeave, bar }: MenuProps): ReactElement {
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ x, y });
  const [open, setOpen] = useState<OpenSubmenu | null>(null);

  // Keep the menu inside the window. A submenu can flip left of its parent.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) {
      return;
    }

    const { width, height } = element.getBoundingClientRect();
    let left = x;
    if (left + width > innerWidth - MENU_MARGIN && flipX !== undefined && flipX - width >= MENU_MARGIN) {
      left = flipX - width;
    }

    setPlace(withinWindow(left, y, width, height));
    focusMenu(element, focus);
  }, [x, y, flipX, focus]);

  // Act on a key that doesn't move the focus. Return whether the menu used it.
  function runKey(key: string, item: MenuItem | undefined): boolean {
    switch (key) {
      case "ArrowRight":
        if (item && !item.separator && item.items && item.enabled) {
          setOpen({ id: item.id, focus: true });
        } else {
          // Without a submenu to enter, move to the next menu bar title.
          bar?.step(1);
        }
        return true;
      case "Enter":
      case " ":
        if (item && !item.separator && item.enabled) {
          if (item.items) {
            setOpen({ id: item.id, focus: true });
          } else {
            closeAppMenu(item);
          }
        }
        return true;
      case "ArrowLeft":
        if (onLeave) {
          onLeave();
        } else {
          bar?.step(-1);
        }
        return true;
      case "Escape":
        if (onLeave) {
          onLeave();
        } else {
          closeAppMenu();
          bar?.escaped();
        }
        return true;
      case "Tab":
        closeAppMenu();
        return true;
      default:
        return false;
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    const focusedId = (document.activeElement as HTMLElement)?.dataset.id;
    const item = items.find(entry => !entry.separator && entry.id === focusedId);
    const handled = moveMenuFocus(enabledItems(list.current), event.key) || runKey(event.key, item);
    if (!handled) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div
      ref={list}
      className={styles.menu}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={{ left: place.x, top: place.y }}
      onKeyDown={onKeyDown}
    >
      {items.map((item, index) =>
        item.separator ? (
          <div key={`separator-${index}`} className={styles.separator} role="separator" />
        ) : (
          <Item key={item.id} item={item} open={open?.id === item.id ? open : null} setOpen={setOpen} bar={bar} />
        ),
      )}
    </div>
  );
}

interface ItemProps {
  item: PageItem;
  open: OpenSubmenu | null;
  setOpen(open: OpenSubmenu | null): void;
  bar?: MenuBarLink;
}

function Item({ item, open, setOpen, bar }: ItemProps): ReactElement | null {
  const button = useRef<HTMLButtonElement>(null);
  const submenu = item.items !== undefined;
  const bounds = open ? button.current?.getBoundingClientRect() : undefined;

  function activate(fromKeyboard: boolean): void {
    if (!item.enabled) {
      return;
    }

    if (submenu) {
      setOpen(open ? null : { id: item.id, focus: fromKeyboard });
    } else {
      closeAppMenu(item);
    }
  }

  function onPointerEnter(): void {
    if (!item.enabled) {
      return;
    }

    button.current?.focus();
    setOpen(submenu ? { id: item.id, focus: false } : null);
  }

  function leaveSubmenu(): void {
    setOpen(null);
    button.current?.focus();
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
        onPointerEnter={onPointerEnter}
        onClick={event => activate(event.detail === 0)}
      >
        <span className={styles.title}>{item.title}</span>
        {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
        {submenu && <SmallChevronRightIcon className={styles.arrow} />}
      </button>
      {open && bounds && item.items && (
        <Menu
          items={item.items}
          x={bounds.right - OVERLAP}
          y={bounds.top - OVERLAP - 1}
          flipX={bounds.left + OVERLAP}
          label={item.title}
          focus={open.focus ? "first" : "none"}
          bar={bar}
          onLeave={leaveSubmenu}
        />
      )}
    </>
  );
}
