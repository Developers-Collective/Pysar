// Pointer gestures for reordering tabs or handing them to another window.
// Each handler uses the render snapshot that received the pointer event.

import type {
  Dispatch,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  SetStateAction,
} from "react";
import type { TabDrop } from "../../../shared/archives";
import { clampDrag, detachedAt, dropIndex } from "../../core/workspace/tabOrder";
import { TAB_GAP } from "../../core/workspace/tabStrip";
import styles from "./ArchiveTabs.module.css";
import type { Drag, Press, TabDragOptions } from "./tabDragTypes";
import type { TabMotion } from "./useTabMotion";

/** A gesture's render snapshot and the refs that survive pointer events. */
export interface TabDragSession extends TabDragOptions, Pick<TabMotion, "itemOf" | "slotsNow" | "rememberPlaces"> {
  drag: Drag | null;
  setDrag: Dispatch<SetStateAction<Drag | null>>;
  autoScroll: RefObject<number>;
  swallowClick: RefObject<boolean>;
}

// Require 4 px of movement to distinguish a drag from a click.
const DRAG_THRESHOLD = 4;

// Auto-scroll zone at each end in pixels and maximum speed in px per frame.
const SCROLL_EDGE = 32;
const SCROLL_SPEED = 14;

const TAB_BUTTONS = `.${styles.close}, .${styles.popOut}`;

/** Update the tab position and detached preview from the current pointer. */
function follow(session: TabDragSession, current: Press): void {
  const { viewport, canLeave, setDrag } = session;

  const list = viewport.current;
  const slot = current.slots[current.index];
  if (!list || !slot) {
    return;
  }

  const page = { width: innerWidth, height: innerHeight };
  current.detached = canLeave && detachedAt(current.clientX, current.clientY, current.strip, page, current.detached);
  if (current.detached) {
    current.to = current.index;
    setDrag({
      id: current.id,
      from: current.index,
      to: current.index,
      dx: 0,
      size: slot.width + TAB_GAP,
      detached: true,
      leaving: false,
      ghost: { x: current.clientX - current.grabX, y: current.clientY - current.grabY, width: slot.width },
    });
    return;
  }

  const pointer = current.clientX - list.getBoundingClientRect().left + list.scrollLeft;
  current.left = clampDrag(current.slots, current.index, slot.left + pointer - current.start);
  current.to = dropIndex(current.slots, current.index, current.left);
  setDrag({
    id: current.id,
    from: current.index,
    to: current.to,
    dx: current.left - slot.left,
    size: slot.width + TAB_GAP,
    detached: false,
    ghost: null,
    leaving: false,
  });
}

/** Scroll an overflowing strip while the held tab is near either end. */
function scrollAtEnds(session: TabDragSession): void {
  const { autoScroll, press, viewport } = session;

  cancelAnimationFrame(autoScroll.current);
  const step = (): void => {
    const current = press.current;
    const list = viewport.current;
    if (!current?.started || !list) {
      return;
    }

    if (list.scrollWidth > list.clientWidth && !current.detached) {
      const depth = edgeDepth(current.clientX, list.getBoundingClientRect());
      const scrolled = list.scrollLeft;

      // The strip scrolls faster the deeper the pointer reaches into the zone.
      if (depth) {
        const speed = Math.min(SCROLL_SPEED, Math.ceil((Math.abs(depth) / SCROLL_EDGE) * SCROLL_SPEED));
        list.scrollLeft += Math.sign(depth) * speed;
      }

      // Scrolling moves the content under the pointer. Place the tab again.
      if (list.scrollLeft !== scrolled) {
        follow(session, current);
      }
    }

    autoScroll.current = requestAnimationFrame(step);
  };

  autoScroll.current = requestAnimationFrame(step);
}

/**
 * Return how far in px the pointer reaches into the auto-scroll zone at either
 * end of the strip. The depth is negative at the start, positive at the end
 * and 0 outside both zones.
 */
function edgeDepth(clientX: number, bounds: DOMRect): number {
  if (clientX < bounds.left + SCROLL_EDGE) {
    return clientX - bounds.left - SCROLL_EDGE;
  }

  if (clientX > bounds.right - SCROLL_EDGE) {
    return clientX - bounds.right + SCROLL_EDGE;
  }

  return 0;
}

/**
 * End the pointer gesture and release capture. Pass true for commit to move or
 * detach the tab. False restores its position.
 */
export function endDrag(session: TabDragSession, commit: boolean): void {
  const { press, autoScroll, swallowClick, onDetach, setDrag, rememberPlaces, onMove } = session;

  const current = press.current;
  press.current = null;
  if (!current?.started) {
    return;
  }

  cancelAnimationFrame(autoScroll.current);
  if (current.element.hasPointerCapture(current.pointerId)) {
    current.element.releasePointerCapture(current.pointerId);
  }

  if (commit) {
    follow(session, current);
  }

  // The click that follows a release fires in the same task. Swallow clicks
  // until the next task.
  swallowClick.current = true;
  window.setTimeout(() => {
    swallowClick.current = false;
  });

  if (commit && current.detached) {
    // Keep the tab out of the strip while the host moves it. stay() puts the
    // tab back if detaching fails.
    const slot = current.slots[current.index]!;
    setDrag({
      id: current.id,
      from: current.index,
      to: current.index,
      dx: 0,
      size: slot.width + TAB_GAP,
      detached: true,
      ghost: null,
      leaving: true,
    });

    const drop: TabDrop = {
      x: current.clientX,
      y: current.clientY,
      windowX: current.clientX - current.grabX - current.firstLeft,
      windowY: current.clientY - current.grabY - current.top,
      stripTop: current.strip.top,
      stripBottom: current.strip.bottom,
    };
    void onDetach(current.id, drop).then(left => {
      if (!left) {
        stay(session, current.id);
      }
    });
    return;
  }

  rememberPlaces();
  setDrag(null);
  if (commit && current.to !== current.index) {
    onMove(current.id, current.to);
  }
}

/** Restore a tab to the strip after the host declines to detach it. */
function stay(session: TabDragSession, id: string): void {
  const { rememberPlaces, setDrag } = session;

  rememberPlaces();
  setDrag(old => (old?.id === id && old.leaving ? null : old));
}

export function pointerDown(
  session: TabDragSession,
  event: ReactPointerEvent<HTMLDivElement>,
  id: string,
  index: number,
): void {
  const { swallowClick, drag, press, order } = session;

  swallowClick.current = false;

  // Close and pop-out buttons must not start a tab drag. Secondary pointers
  // must not replace the primary gesture.
  const onButton = event.target instanceof Element && event.target.closest(TAB_BUTTONS) !== null;
  if (event.button !== 0 || !event.isPrimary || drag?.leaving || press.current?.started || onButton) {
    return;
  }

  press.current = {
    id,
    index,
    pointerId: event.pointerId,
    element: event.currentTarget,
    x: event.clientX,
    y: event.clientY,
    clientX: event.clientX,
    clientY: event.clientY,
    started: false,
    order,
    slots: [],
    start: 0,
    left: 0,
    to: index,
    detached: false,
    grabX: 0,
    grabY: 0,
    strip: { top: 0, bottom: 0 },
    firstLeft: 0,
    top: 0,
  };
}

export function pointerMove(session: TabDragSession, event: ReactPointerEvent<HTMLDivElement>): void {
  const { press, viewport, tabs, windowCount } = session;

  const current = press.current;
  const list = viewport.current;
  if (!current || current.pointerId !== event.pointerId || !list) {
    return;
  }

  current.clientX = event.clientX;
  current.clientY = event.clientY;
  if (!current.started) {
    // Released elsewhere without a drag. The pointer is just passing over.
    if (!(event.buttons & 1)) {
      press.current = null;
      return;
    }

    // A lone tab in the only window has nowhere to go.
    const moved = Math.hypot(event.clientX - current.x, event.clientY - current.y);
    if (moved < DRAG_THRESHOLD || (tabs.length < 2 && windowCount < 2)) {
      return;
    }

    startDrag(session, current, list, event.pointerId);
  }

  follow(session, current);
}

/** Measure the strip and capture the pointer when a press becomes a drag. */
function startDrag(session: TabDragSession, current: Press, list: HTMLDivElement, pointerId: number): void {
  const { tabs, itemOf, slotsNow, activeId, onSelect } = session;

  current.started = true;

  // Stop the tabs' slide animations so the slots measure where tabs rest.
  for (const tab of tabs) {
    const animations = itemOf(tab.id)?.getAnimations() ?? [];
    for (const animation of animations) {
      animation.cancel();
    }
  }

  current.slots = slotsNow();
  const bounds = list.getBoundingClientRect();
  const held = current.element.getBoundingClientRect();
  current.start = current.x - bounds.left + list.scrollLeft;
  current.grabX = current.x - held.left;
  current.grabY = current.y - held.top;
  current.strip = { top: bounds.top, bottom: bounds.bottom };

  // A new window shows the tab first, at the strip's start.
  current.firstLeft = bounds.left + (current.slots[0]?.left ?? 0);
  current.top = held.top;

  // Capture the pointer to receive moves and release outside the window.
  // The next move or release ends a drag whose capture failed.
  try {
    current.element.setPointerCapture(pointerId);
  } catch {
    // The pointer may already be gone when capture is requested.
  }

  // Dragging a tab also activates it, as in a browser.
  if (current.id !== activeId) {
    onSelect(current.id);
  }

  scrollAtEnds(session);
}

export function pointerUp(session: TabDragSession, event: ReactPointerEvent<HTMLDivElement>): void {
  const { press } = session;

  if (press.current?.pointerId === event.pointerId) {
    press.current.clientX = event.clientX;
    press.current.clientY = event.clientY;
    endDrag(session, true);
  }
}

export function pointerCancel(session: TabDragSession, event: ReactPointerEvent<HTMLDivElement>): void {
  const { press } = session;

  if (press.current?.pointerId === event.pointerId) {
    endDrag(session, false);
  }
}

export function lostPointerCapture(session: TabDragSession, event: ReactPointerEvent<HTMLDivElement>): void {
  const { press } = session;

  if (press.current?.started && press.current.pointerId === event.pointerId) {
    endDrag(session, false);
  }
}

export function clickCapture(session: TabDragSession, event: ReactMouseEvent<HTMLDivElement>): void {
  const { swallowClick } = session;

  if (!swallowClick.current) {
    return;
  }

  swallowClick.current = false;
  event.preventDefault();
  event.stopPropagation();
}
