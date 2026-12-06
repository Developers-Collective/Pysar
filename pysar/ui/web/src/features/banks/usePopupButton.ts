import { type MouseEvent, type RefObject, useEffect, useRef, useState } from "react";
import type { Anchor } from "../../ui/menus/menuModel";

/** A button's popup: where it opens and the handlers that open and close it. */
export interface PopupButton {
  /** Attach to the button. Closing the popup focuses the button again. */
  trigger: RefObject<HTMLButtonElement | null>;

  /** Where the popup opens, or null while it's closed. */
  anchor: Anchor | null;
  open(event: MouseEvent<HTMLButtonElement>): void;
  close(): void;
}

/**
 * Open a menu or a popover under a button. The popup's left edge lines up
 * with the button's.
 *
 * Pass width to line up the right edges instead, for a popup of that width
 * under a button at the end of a row.
 */
export function usePopupButton(width?: number): PopupButton {
  const trigger = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const closing = useRef(false);

  // The popup is a modal dialog, and removing an open dialog drops the focus
  // instead of handing it back. Focus the button once the popup is gone,
  // unless the picked item focused something else, like a field it opened.
  useEffect(() => {
    if (anchor !== null || !closing.current) {
      return;
    }

    closing.current = false;
    if (!document.activeElement || document.activeElement === document.body) {
      trigger.current?.focus();
    }
  }, [anchor]);

  function open(event: MouseEvent<HTMLButtonElement>): void {
    const box = event.currentTarget.getBoundingClientRect();
    const x = width === undefined ? box.left : box.right - width;
    setAnchor({ x, y: box.bottom + 4, above: box.top - 4 });
  }

  function close(): void {
    closing.current = true;
    setAnchor(null);
  }

  return { trigger, anchor, open, close };
}
