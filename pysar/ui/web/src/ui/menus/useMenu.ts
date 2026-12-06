// Behavior shared by the page's modal menus and cards: placement before
// paint, focus movement between actions, and closing from outside.

import {
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { moveMenuFocus, onClosePageMenus, withinWindow } from "../../core/menuState";
import { type Anchor, placeNear } from "./menuModel";

interface MenuAction {
  enabled?: boolean;
  run(): void;
}

/** DOM targets and handlers for a modal list of menu actions. */
interface Menu {
  layer: RefObject<HTMLDialogElement | null>;
  list: RefObject<HTMLDivElement | null>;
  place: { x: number; y: number };
  pick(item: MenuAction): void;
  onKeyDown(event: KeyboardEvent): void;
}

/** Position a menu before paint and keep its focus inside enabled actions. */
export function useMenu(anchor: Anchor, onClose: () => void, openAbove = false): Menu {
  const layer = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ x: anchor.x, y: anchor.y });

  // The global listener is registered once but must call the latest parent.
  const latestClose = useRef(onClose);
  latestClose.current = onClose;

  // Close synchronously before another dialog takes the modal layer.
  useEffect(() => {
    return onClosePageMenus(() => {
      layer.current?.close();
      latestClose.current();
    });
  }, []);

  useMenuPlacement(layer, list, anchor, openAbove, setPlace);

  function pick(item: MenuAction): void {
    if (item.enabled === false) {
      return;
    }

    // Restore focus before the action opens a view or another dialog.
    onClose();
    item.run();
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === "Tab") {
      onClose();
    } else if (!moveMenuFocus(enabledItems(list.current), event.key)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  return { layer, list, place, pick, onKeyDown };
}

/** Handlers that close a modal menu or card from its dialog layer. */
export interface LayerDismiss {
  onCancel(event: SyntheticEvent): void;
  onClick(event: MouseEvent): void;
  onContextMenu(event: MouseEvent): void;
}

/**
 * Return handlers for a dialog layer that call onClose on Escape and on a
 * click or right-click outside the layer's content. A right-click there opens
 * no browser menu.
 */
export function layerDismiss(onClose: () => void): LayerDismiss {
  const outside = (event: MouseEvent): boolean => event.target === event.currentTarget;

  return {
    onCancel: event => {
      event.preventDefault();
      onClose();
    },
    onClick: event => {
      if (outside(event)) {
        onClose();
      }
    },
    onContextMenu: event => {
      event.preventDefault();
      if (outside(event)) {
        onClose();
      }
    },
  };
}

function enabledItems(list: HTMLElement | null): HTMLElement[] {
  const selector = ':is([role="menuitem"], [role="menuitemcheckbox"]):not([aria-disabled="true"])';

  return [...(list?.querySelectorAll<HTMLElement>(selector) ?? [])];
}

function useMenuPlacement(
  layer: RefObject<HTMLDialogElement | null>,
  list: RefObject<HTMLDivElement | null>,
  anchor: Anchor,
  openAbove: boolean,
  setPlace: (place: { x: number; y: number }) => void,
): void {
  const { x, y, above } = anchor;

  // Measure after opening the dialog. Hidden dialogs have no usable bounds.
  useLayoutEffect(() => {
    const element = list.current;
    const dialog = layer.current;
    if (!element) {
      return;
    }

    if (dialog && !dialog.open) {
      dialog.showModal();
    }

    const { width, height } = element.getBoundingClientRect();
    const viewport = { width: innerWidth, height: innerHeight };
    if (openAbove) {
      setPlace(withinWindow(x, y - height, width, height, viewport));
    } else {
      setPlace(placeNear({ x, y, above }, width, height, viewport));
    }

    enabledItems(element)[0]?.focus();

    // Close before removal so focus returns to the previously focused element.
    return () => dialog?.close();
  }, [x, y, above, openAbove]);
}
