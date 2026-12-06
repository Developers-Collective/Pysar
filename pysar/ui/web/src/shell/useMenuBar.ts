import {
  type KeyboardEventHandler,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { closeAppMenu, getAppMenu, type Item, subscribeAppMenu } from "../core/menuState";
import { menuBarEvents } from "./menuBarEvents";
import { useMenus } from "./menuHost";
import { fitMenus, type MenuLayout, type Mnemonic, mnemonicsOf } from "./menuModel";
import { useMenuKeys } from "./useMenuKeys";

/** The menus and event handlers displayed by the title bar. */
export interface MenuBarState {
  menus: Item[];
  mnemonics: (Mnemonic | null)[];
  bar: RefObject<HTMLDivElement | null>;
  measure: RefObject<HTMLDivElement | null>;
  layout: MenuLayout;
  open: number | null;
  keyboard: boolean;
  altHeld: boolean;
  overflowIndex: number;
  onKeyDown: KeyboardEventHandler;
  setKeyboard(active: boolean): void;
  openMenu(index: number, fromKeyboard: boolean): void;
}

/**
 * Coordinate menu focus with the modal menu and its title bar buttons.
 *
 * onMeasure receives the bar's width in px with every title showing, each
 * time the titles change.
 */
export function useMenuBar(onMeasure?: (width: number) => void): MenuBarState {
  const menus = useMenus();
  const mnemonics = mnemonicsOf(menus);
  const bar = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const layout = useMenuLayout(bar, measure, menus, onMeasure);
  const open = useSyncExternalStore(subscribeAppMenu, getAppMenu)?.bar?.index ?? null;

  // Focused from the keyboard. Shows the mnemonics like holding Alt does.
  const [keyboard, setKeyboard] = useState(false);
  const [altHeld, setAltHeld] = useState(false);

  // Restore this element's focus when keyboard navigation leaves the bar.
  const previous = useRef<HTMLElement | null>(null);

  // Set when the menu just closed with Escape. The bar then keeps the focus.
  const escaped = useRef(false);

  // The open menu and window listeners keep handlers across renders.
  // Those handlers read current menus and layout through this ref.
  const state = useRef({ menus, layout });
  state.current = { menus, layout };

  // More uses the index immediately after the last menu.
  const overflowIndex = menus.length;

  const { order, leave, focusTitle, mnemonicIndex, openMenu, onKeyDown } = menuBarEvents({
    bar,
    state,
    previous,
    escaped,
    setKeyboard,
  });

  // Escape keeps focus in the menu bar. Other ways of closing a menu release
  // the bar's keyboard focus after the dialog restores focus.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open !== null) {
      wasOpen.current = true;
      return;
    }

    if (!wasOpen.current) {
      return;
    }

    wasOpen.current = false;
    if (escaped.current) {
      escaped.current = false;
      return;
    }

    requestAnimationFrame(() => {
      if (bar.current?.contains(document.activeElement)) {
        leave();
      } else {
        setKeyboard(false);
      }
    });
  }, [open]);

  // Close a menu if resizing removes its title or overflow button.
  useEffect(() => {
    const index = getAppMenu()?.bar?.index;
    if (index !== undefined && !order().includes(index)) {
      closeAppMenu();
    }
  }, [layout]);

  useMenuKeys({ bar, order, leave, focusTitle, mnemonicIndex, openMenu, setAltHeld });

  return {
    menus,
    mnemonics,
    bar,
    measure,
    layout,
    open,
    keyboard,
    altHeld,
    overflowIndex,
    onKeyDown,
    setKeyboard,
    openMenu,
  };
}

/** Measure hidden full-width titles to decide which menus fit in the bar. */
function useMenuLayout(
  bar: RefObject<HTMLDivElement | null>,
  measure: RefObject<HTMLDivElement | null>,
  menus: readonly Item[],
  onMeasure?: (width: number) => void,
): MenuLayout {
  const [layout, setLayout] = useState<MenuLayout>({ shown: 0, overflow: "none" });

  // Menu text and available width can change independently.
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) {
      return;
    }

    const fit = (): void => {
      const widths = [...measure.current!.children].map(title => title.getBoundingClientRect().width);

      let total = 0;
      for (const width of widths) {
        total += width;
      }

      // Round up so the bar never ends up a fraction of a pixel short.
      onMeasure?.(Math.ceil(total));

      const next = fitMenus(widths, element.clientWidth);
      setLayout(now => (now.shown === next.shown && now.overflow === next.overflow ? now : next));
    };

    const observer = new ResizeObserver(fit);
    observer.observe(element);
    fit();

    return () => observer.disconnect();
  }, [menus, onMeasure]);

  return layout;
}
