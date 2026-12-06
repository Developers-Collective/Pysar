import { useLayoutEffect, useRef } from "react";
import { arrivalIndex, type TabSlot } from "../../core/workspace/tabOrder";
import { reducedMotion } from "../../core/workspace/tabStrip";
import type { Drag, TabDragOptions } from "./tabDragTypes";

// Tabs settle into place over 150 ms after a move. CSS handles the shift that
// makes room during a drag.
const SLIDE = { duration: 150, easing: "cubic-bezier(.2, 0, 0, 1)" };

// A tab dropped in from another window fades in from just above its place.
const ARRIVE: Keyframe[] = [
  { opacity: 0, transform: "translateY(-6px)" },
  { opacity: 1, transform: "none" },
];

type TabMotionOptions = Pick<
  TabDragOptions,
  "tabs" | "order" | "buttons" | "viewport" | "press" | "onMove" | "onPlaced"
>;

/** Snapshots and animations shared by pointer and keyboard tab moves. */
export interface TabMotion {
  /** The tab's element in the strip, the parent of its button. */
  itemOf(id: string): HTMLElement | null;

  /** Measure where every tab is drawn now, in px of the scrolled content. */
  slotsNow(): TabSlot[];

  /** Note where the tabs are so the next move slides them from there. */
  rememberPlaces(): void;
  moveWithKeys(id: string, to: number): void;
}

/** Animate tab placement and keep keyboard moves focused and visible. */
export function useTabMotion(
  { tabs, order, buttons, viewport, press, onMove, onPlaced }: TabMotionOptions,
  drag: Drag | null,
): TabMotion {
  // The tab positions before a move, for the slide animation.
  const before = useRef<Map<string, number> | null>(null);

  // The tab moved with the keyboard. It keeps focus.
  const refocus = useRef<string | null>(null);

  const itemOf = (id: string): HTMLElement | null => buttons.current.get(id)?.parentElement ?? null;

  // Return the element's left edge in px within the strip's scrolled content.
  // Transforms count, so a tab that is shifted aside reports where it's drawn.
  function contentLeft(element: Element): number {
    const list = viewport.current!;
    return element.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft;
  }

  function slotsNow(): TabSlot[] {
    return tabs.map(tab => {
      const item = itemOf(tab.id);
      if (!item) {
        return { left: 0, width: 0 };
      }

      return { left: contentLeft(item), width: item.getBoundingClientRect().width };
    });
  }

  function rememberPlaces(): void {
    const places = new Map<string, number>();
    for (const tab of tabs) {
      const item = itemOf(tab.id);
      if (item) {
        places.set(tab.id, contentLeft(item));
      }
    }

    before.current = places;
  }

  function moveWithKeys(id: string, to: number): void {
    rememberPlaces();
    refocus.current = id;
    onMove(id, to);
  }

  // Focus a tab that moved with the keyboard and scroll it into view.
  function focusMoved(id: string): void {
    buttons.current.get(id)?.focus({ preventScroll: true });
    const list = viewport.current;
    const item = itemOf(id);
    if (!list || !item) {
      return;
    }

    const bounds = item.getBoundingClientRect();
    const visible = list.getBoundingClientRect();
    if (bounds.left < visible.left) {
      list.scrollLeft -= visible.left - bounds.left;
    } else if (bounds.right > visible.right) {
      list.scrollLeft += bounds.right - visible.right;
    }
  }

  // After a drop or keyboard move, slide tabs from their old positions (FLIP).
  useLayoutEffect(() => {
    const places = before.current;
    if (!places || press.current?.started) {
      return;
    }

    before.current = null;
    const id = refocus.current;
    refocus.current = null;
    if (id) {
      focusMoved(id);
    }

    if (reducedMotion()) {
      return;
    }

    for (const tab of tabs) {
      const item = itemOf(tab.id);
      const was = places.get(tab.id);
      if (!item || was === undefined) {
        continue;
      }

      const offset = was - contentLeft(item);
      if (Math.abs(offset) >= 0.5) {
        item.animate([{ transform: `translateX(${offset}px)` }, { transform: "none" }], SLIDE);
      }
    }
  }, [drag, order]);

  // Move a tab dropped in from another window to its drop position.
  useLayoutEffect(() => {
    const arrived = tabs.find(tab => tab.arrivedAt !== null && tab.arrivedAt !== undefined);
    const list = viewport.current;
    if (!arrived || !list || press.current?.started) {
      return;
    }

    onPlaced(arrived.id);

    const index = tabs.indexOf(arrived);
    const slots = slotsNow();
    const dropX = arrived.arrivedAt! - list.getBoundingClientRect().left + list.scrollLeft;
    const to = arrivalIndex(slots, index, dropX);
    if (!reducedMotion()) {
      itemOf(arrived.id)?.animate(ARRIVE, SLIDE);
    }

    if (to !== index) {
      rememberPlaces();
      onMove(arrived.id, to);
    }
  }, [tabs]);

  return { itemOf, slotsNow, rememberPlaces, moveWithKeys };
}
