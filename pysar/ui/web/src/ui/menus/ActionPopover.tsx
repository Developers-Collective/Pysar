import { type ReactElement, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { onClosePageMenus } from "../../core/menuState";
import styles from "./ActionPopover.module.css";
import { type Anchor, placeNear } from "./menuModel";
import { layerDismiss } from "./useMenu";

interface ActionPopoverProps {
  anchor: Anchor;
  label: string;

  /** Added to the card's class, like a picker's narrower width. */
  className?: string;
  children: ReactNode;
  onClose(): void;
}

/** A modal card near a menu or button. Escape and outside clicks close it. */
export function ActionPopover({ anchor, label, className, children, onClose }: ActionPopoverProps): ReactElement {
  const { layer, card, place } = usePopoverPlacement(anchor, onClose);
  const cardClass = className ? `${styles.card} ${className}` : styles.card;

  return (
    <dialog ref={layer} className={styles.layer} aria-label={label} {...layerDismiss(onClose)}>
      <section ref={card} className={cardClass} style={{ left: place.x, top: place.y }}>
        {children}
      </section>
    </dialog>
  );
}

interface PopoverPlacement {
  layer: RefObject<HTMLDialogElement | null>;
  card: RefObject<HTMLElement | null>;
  place: Anchor;
}

function usePopoverPlacement(anchor: Anchor, onClose: () => void): PopoverPlacement {
  const layer = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLElement>(null);
  const [place, setPlace] = useState(anchor);

  // The listener stays registered while the parent's close callback changes.
  const latestClose = useRef(onClose);
  latestClose.current = onClose;

  // A replacement sheet can close menus after unmount but before cleanup.
  // Do nothing once the dialog ref has been cleared.
  useEffect(() => {
    return onClosePageMenus(() => {
      if (!layer.current) {
        return;
      }

      layer.current.close();
      latestClose.current();
    });
  }, []);

  // Open before measuring and position before paint to avoid a visible jump.
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) {
      return;
    }

    if (layer.current && !layer.current.open) {
      layer.current.showModal();
    }

    const { width, height } = element.getBoundingClientRect();
    const viewport = { width: innerWidth, height: innerHeight };
    setPlace(placeNear(anchor, width, height, viewport));

    // Prefer the safe way forward over Cancel when both are offered.
    const primary = element.querySelector<HTMLElement>("[data-primary]");
    const first = element.querySelector<HTMLElement>("button");
    (primary ?? first)?.focus();
  }, [anchor.x, anchor.y, anchor.above]);

  return { layer, card, place };
}
