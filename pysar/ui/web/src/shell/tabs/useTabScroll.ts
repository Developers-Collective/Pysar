import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MIN_TAB_WIDTH, reducedMotion, type StripTab, TAB_GAP } from "../../core/workspace/tabStrip";
import type { Press } from "./tabDragTypes";

// Pixels per line for a wheel that reports its turns in lines.
const LINE_HEIGHT = 16;

interface TabScrollOptions {
  tabs: readonly StripTab[];
  activeId: string | null;
  press: RefObject<Press | null>;
  onOverflowChange?(overflow: boolean): void;
}

/** Strip elements and scroll state used by tab rendering and dragging. */
export interface TabScroll {
  openButton: RefObject<HTMLButtonElement | null>;
  track: RefObject<HTMLDivElement | null>;
  viewport: RefObject<HTMLDivElement | null>;
  buttons: RefObject<Map<string, HTMLButtonElement>>;

  /** Whether focus is in the strip. Stays true when focus drops to the body. */
  focusWithin: RefObject<boolean>;
  scroll: StripScroll;
  measure(): void;

  /** Scroll by most of the strip's width, left for -1 and right for 1. */
  moveScroll(direction: number): void;
}

/** Whether the tabs overflow the strip and which ends hide some of them. */
interface StripScroll {
  overflow: boolean;
  left: boolean;
  right: boolean;
}

/** Keep the active tab visible and scroll the strip with the mouse wheel. */
export function useTabScroll({ tabs, activeId, press, onOverflowChange }: TabScrollOptions): TabScroll {
  const openButton = useRef<HTMLButtonElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const focusWithin = useRef(false);
  const [scroll, setScroll] = useState<StripScroll>({ overflow: false, left: false, right: false });

  useEffect(() => {
    onOverflowChange?.(scroll.overflow);
  }, [scroll.overflow, onOverflowChange]);

  const measure = useCallback((): void => {
    const area = track.current;
    const list = viewport.current;
    if (!area || !list) {
      return;
    }

    // Measure the full track width without the arrows. Counting their width
    // could keep a nearly full strip in overflow mode.
    const needed = tabs.length * MIN_TAB_WIDTH + Math.max(0, tabs.length - 1) * TAB_GAP;
    const next = {
      overflow: needed > area.clientWidth + 1,
      left: list.scrollLeft > 1,
      right: list.scrollLeft + list.clientWidth < list.scrollWidth - 1,
    };

    setScroll(old => {
      const unchanged = old.overflow === next.overflow && old.left === next.left && old.right === next.right;
      return unchanged ? old : next;
    });
  }, [tabs.length]);

  const revealActive = useCallback((): void => {
    const list = viewport.current;
    const item = activeId ? buttons.current.get(activeId)?.parentElement : null;

    // During a drag, useTabDrag scrolls the strip.
    if (!list || !item || press.current?.started) {
      return;
    }

    const bounds = item.getBoundingClientRect();
    const visible = list.getBoundingClientRect();
    if (bounds.left < visible.left) {
      list.scrollLeft -= visible.left - bounds.left;
    } else if (bounds.right > visible.right) {
      list.scrollLeft += bounds.right - visible.right;
    }
  }, [activeId]);

  useLayoutEffect(() => {
    const area = track.current;
    const list = viewport.current;
    if (!area || !list) {
      return;
    }

    const observer = new ResizeObserver(() => {
      revealActive();
      measure();
    });
    observer.observe(area);
    observer.observe(list);

    // A vertical wheel turn scrolls an overflowing strip sideways. Ctrl+wheel
    // and horizontal scrolling keep their default behavior.
    const wheel = (event: WheelEvent): void => {
      const horizontal = Math.abs(event.deltaX) >= Math.abs(event.deltaY);
      const overflowing = list.scrollWidth > list.clientWidth;
      if (event.ctrlKey || horizontal || !overflowing) {
        return;
      }

      event.preventDefault();
      list.scrollLeft += wheelPixels(event, list);
    };

    list.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      list.removeEventListener("wheel", wheel);
    };
  }, [measure, revealActive]);

  // Closing the focused tab drops focus to the body. Give focus to the new
  // active tab, or to the open button when no tab is left.
  useLayoutEffect(() => {
    if (focusWithin.current && document.activeElement === document.body) {
      const target = activeId ? buttons.current.get(activeId) : openButton.current;
      target?.focus({ preventScroll: true });
    }

    revealActive();
    measure();
  }, [activeId, tabs.length, scroll.overflow, revealActive, measure]);

  function moveScroll(direction: number): void {
    const list = viewport.current;
    if (!list) {
      return;
    }

    list.scrollBy({
      left: direction * Math.max(MIN_TAB_WIDTH, list.clientWidth * 0.75),
      behavior: reducedMotion() ? "auto" : "smooth",
    });
  }

  return { openButton, track, viewport, buttons, focusWithin, scroll, measure, moveScroll };
}

/** Return the wheel's vertical delta in px. A page is the strip's width. */
function wheelPixels(event: WheelEvent, list: HTMLElement): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * LINE_HEIGHT;
  }

  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * list.clientWidth;
  }

  return event.deltaY;
}
