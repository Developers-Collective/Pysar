import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
  type RefObject } from "react";
import type { TabDrop } from "../../shared/archives";
import { arrivalIndex, clampDrag, detachedAt, dropIndex, type TabSlot } from "./tabOrder";
import { reducedMotion, TAB_GAP, type StripTab } from "./tabStrip";
import styles from "./ArchiveTabs.module.css";

// px a press must move before it becomes a drag
const DRAG_THRESHOLD = 4;
// Auto-scroll zone at the strip's ends (px), and max speed (px per frame)
const SCROLL_EDGE = 32;
const SCROLL_SPEED = 14;
// Settle animation after a move. The make-room shift during a drag is in the CSS.
const SLIDE = { duration: 150, easing: "cubic-bezier(.2, 0, 0, 1)" };

/** A press on a tab. It becomes a drag after DRAG_THRESHOLD. */
export interface Press {
  id: string;
  index: number;
  pointerId: number;
  element: HTMLElement;
  // x, y: the press start. clientX, clientY: the pointer now.
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  started: boolean;
  // Snapshot at drag start: tab order, slots and the content x under the pointer
  order: string;
  slots: TabSlot[];
  start: number;
  // The tab's current left edge and its drop index
  left: number;
  to: number;
  // Detach geometry in page coordinates: grab offset and strip extent, plus the first tab's
  // left and the held tab's top
  detached: boolean;
  grabX: number;
  grabY: number;
  strip: { top: number; bottom: number };
  firstLeft: number;
  top: number;
}

/** The drag's render state. A detached tab is drawn as a ghost under the pointer.
    leaving keeps it out of the strip while the host moves it. */
export interface Drag {
  id: string; from: number; to: number; dx: number; size: number;
  detached: boolean; ghost: { x: number; y: number; width: number } | null; leaving: boolean;
}

interface TabDragOptions {
  tabs: readonly StripTab[];
  /** The tab ids joined by newlines, for cheap change detection */
  order: string;
  activeId: string | null;
  windowCount: number;
  /** Whether a tab may be dragged out: to a new window, or a single tab into another window */
  canLeave: boolean;
  viewport: RefObject<HTMLDivElement | null>;
  buttons: RefObject<Map<string, HTMLButtonElement>>;
  /** Shared with the strip so it can tell whether a drag is active */
  press: RefObject<Press | null>;
  onSelect(id: string): void;
  onMove(id: string, index: number): void;
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;
  onPlaced(id: string): void;
}

/** Tab reordering by pointer or keyboard. Dragged off the strip, a tab moves to a new window or into another window's tabs. */
export function useTabDrag({ tabs, order, activeId, windowCount, canLeave, viewport, buttons, press, onSelect, onMove, onDetach,
  onPlaced }: TabDragOptions) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const autoScroll = useRef(0);
  // Releasing a drag fires a click that mustn't select or close anything
  const swallowClick = useRef(false);
  // Tab positions before a move, for the slide animation
  const before = useRef<Map<string, number> | null>(null);
  // The tab moved with the keyboard. It keeps focus.
  const refocus = useRef<string | null>(null);

  const itemOf = (id: string) => buttons.current.get(id)?.parentElement ?? null;

  /** An element's current x in the strip's scroll content, including any shift */
  function contentLeft(element: Element): number {
    const list = viewport.current!;
    return element.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft;
  }

  function slotsNow(): TabSlot[] {
    return tabs.map(tab => {
      const item = itemOf(tab.id);
      return item ? { left: contentLeft(item), width: item.getBoundingClientRect().width } : { left: 0, width: 0 };
    });
  }

  function rememberPlaces() {
    const places = new Map<string, number>();
    for (const tab of tabs) {
      const item = itemOf(tab.id);
      if (item) places.set(tab.id, contentLeft(item));
    }
    before.current = places;
  }

  /** Updates the drag for the pointer position */
  function follow(current: Press) {
    const list = viewport.current;
    const slot = current.slots[current.index];
    if (!list || !slot) return;
    current.detached = canLeave && detachedAt(current.clientX, current.clientY, current.strip,
      { width: innerWidth, height: innerHeight }, current.detached);
    if (current.detached) {
      current.to = current.index;
      setDrag({ id: current.id, from: current.index, to: current.index, dx: 0, size: slot.width + TAB_GAP, detached: true, leaving: false,
        ghost: { x: current.clientX - current.grabX, y: current.clientY - current.grabY, width: slot.width } });
      return;
    }
    const pointer = current.clientX - list.getBoundingClientRect().left + list.scrollLeft;
    current.left = clampDrag(current.slots, current.index, slot.left + pointer - current.start);
    current.to = dropIndex(current.slots, current.index, current.left);
    setDrag({ id: current.id, from: current.index, to: current.to, dx: current.left - slot.left, size: slot.width + TAB_GAP,
      detached: false, ghost: null, leaving: false });
  }

  /** Auto-scrolls an overflowing strip while the tab is held near either end */
  function scrollAtEnds() {
    cancelAnimationFrame(autoScroll.current);
    const step = () => {
      const current = press.current, list = viewport.current;
      if (!current?.started || !list) return;
      if (list.scrollWidth > list.clientWidth && !current.detached) {
        const bounds = list.getBoundingClientRect();
        const depth = current.clientX < bounds.left + SCROLL_EDGE ? current.clientX - bounds.left - SCROLL_EDGE
          : current.clientX > bounds.right - SCROLL_EDGE ? current.clientX - bounds.right + SCROLL_EDGE : 0;
        const scrolled = list.scrollLeft;
        if (depth) list.scrollLeft += Math.sign(depth) * Math.min(SCROLL_SPEED, Math.ceil(Math.abs(depth) / SCROLL_EDGE * SCROLL_SPEED));
        if (list.scrollLeft !== scrolled) follow(current);
      }
      autoScroll.current = requestAnimationFrame(step);
    };
    autoScroll.current = requestAnimationFrame(step);
  }

  /** Ends a drag. With commit the tab lands or detaches. Otherwise it goes back. */
  function endDrag(commit: boolean) {
    const current = press.current;
    press.current = null;
    if (!current?.started) return;
    cancelAnimationFrame(autoScroll.current);
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId);
    if (commit) follow(current);
    // Any click fires in the same task as the release
    swallowClick.current = true;
    window.setTimeout(() => { swallowClick.current = false; });
    if (commit && current.detached) {
      // Keep it out of the strip while it leaves. stay() puts it back if the detach fails.
      const slot = current.slots[current.index]!;
      setDrag({ id: current.id, from: current.index, to: current.index, dx: 0, size: slot.width + TAB_GAP, detached: true, ghost: null, leaving: true });
      void onDetach(current.id, {
        x: current.clientX, y: current.clientY,
        windowX: current.clientX - current.grabX - current.firstLeft, windowY: current.clientY - current.grabY - current.top,
        stripTop: current.strip.top, stripBottom: current.strip.bottom,
      }).then(left => { if (!left) stay(current.id); });
      return;
    }
    rememberPlaces();
    setDrag(null);
    if (commit && current.to !== current.index) onMove(current.id, current.to);
  }

  function stay(id: string) {
    rememberPlaces();
    setDrag(old => old?.id === id && old.leaving ? null : old);
  }

  function pointerDown(event: ReactPointerEvent<HTMLDivElement>, id: string, index: number) {
    swallowClick.current = false;
    // Ignore presses on its buttons and secondary pointers
    if (event.button !== 0 || !event.isPrimary || drag?.leaving || press.current?.started
      || (event.target as Element).closest(`.${styles.close}, .${styles.popOut}`)) return;
    press.current = { id, index, pointerId: event.pointerId, element: event.currentTarget, x: event.clientX, y: event.clientY,
      clientX: event.clientX, clientY: event.clientY, started: false, order, slots: [], start: 0, left: 0, to: index,
      detached: false, grabX: 0, grabY: 0, strip: { top: 0, bottom: 0 }, firstLeft: 0, top: 0 };
  }

  function pointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const current = press.current, list = viewport.current;
    if (!current || current.pointerId !== event.pointerId || !list) return;
    current.clientX = event.clientX;
    current.clientY = event.clientY;
    if (!current.started) {
      // Released elsewhere without a drag. The pointer is just passing over.
      if (!(event.buttons & 1)) {
        press.current = null;
        return;
      }
      // A lone tab can only be dragged into another window
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG_THRESHOLD || (tabs.length < 2 && windowCount < 2)) return;
      current.started = true;
      for (const tab of tabs) itemOf(tab.id)?.getAnimations().forEach(animation => animation.cancel());
      current.slots = slotsNow();
      const bounds = list.getBoundingClientRect(), held = current.element.getBoundingClientRect();
      current.start = current.x - bounds.left + list.scrollLeft;
      current.grabX = current.x - held.left;
      current.grabY = current.y - held.top;
      current.strip = { top: bounds.top, bottom: bounds.bottom };
      // A new window shows the tab first, at the strip's start
      current.firstLeft = bounds.left + (current.slots[0]?.left ?? 0);
      current.top = held.top;
      // Capture to get moves and the release outside the window. Capturing a pointer that's
      // already gone throws. Its drag then ends with its next move or release.
      try { current.element.setPointerCapture(event.pointerId); } catch { /* see above */ }
      // Like browsers, dragging a tab activates it
      if (current.id !== activeId) onSelect(current.id);
      scrollAtEnds();
    }
    follow(current);
  }

  function pointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (press.current?.pointerId === event.pointerId) {
      press.current.clientX = event.clientX;
      press.current.clientY = event.clientY;
      endDrag(true);
    }
  }

  function pointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (press.current?.pointerId === event.pointerId) endDrag(false);
  }

  function lostPointerCapture(event: ReactPointerEvent<HTMLDivElement>) {
    if (press.current?.started && press.current.pointerId === event.pointerId) endDrag(false);
  }

  function clickCapture(event: ReactMouseEvent<HTMLDivElement>) {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  }

  function moveWithKeys(id: string, to: number) {
    rememberPlaces();
    refocus.current = id;
    onMove(id, to);
  }

  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || !press.current?.started) return;
      event.preventDefault();
      event.stopPropagation();
      endDrag(false);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  // Opening or closing a tab mid-drag cancels the drag. Once a leaving tab is gone, clear the drag.
  useLayoutEffect(() => {
    if (press.current?.started && press.current.order !== order) endDrag(false);
    if (drag?.leaving && !tabs.some(tab => tab.id === drag.id)) setDrag(null);
  });

  useLayoutEffect(() => () => cancelAnimationFrame(autoScroll.current), []);

  // After a drop or keyboard move, slide tabs from their old positions (FLIP)
  useLayoutEffect(() => {
    const places = before.current;
    if (!places || press.current?.started) return;
    before.current = null;
    const id = refocus.current;
    refocus.current = null;
    if (id) {
      buttons.current.get(id)?.focus({ preventScroll: true });
      const list = viewport.current, item = itemOf(id);
      if (list && item) {
        const bounds = item.getBoundingClientRect(), visible = list.getBoundingClientRect();
        if (bounds.left < visible.left) list.scrollLeft -= visible.left - bounds.left;
        else if (bounds.right > visible.right) list.scrollLeft += bounds.right - visible.right;
      }
    }
    if (reducedMotion()) return;
    for (const tab of tabs) {
      const item = itemOf(tab.id), was = places.get(tab.id);
      if (!item || was === undefined) continue;
      const offset = was - contentLeft(item);
      if (Math.abs(offset) >= .5) item.animate([{ transform: `translateX(${offset}px)` }, { transform: "none" }], SLIDE);
    }
  }, [drag, order]);

  // Move a tab dropped in from another window to its drop position
  useLayoutEffect(() => {
    const arrived = tabs.find(tab => tab.arrivedAt !== null && tab.arrivedAt !== undefined);
    const list = viewport.current;
    if (!arrived || !list || press.current?.started) return;
    onPlaced(arrived.id);
    const index = tabs.indexOf(arrived);
    const to = arrivalIndex(slotsNow(), index, arrived.arrivedAt! - list.getBoundingClientRect().left + list.scrollLeft);
    if (!reducedMotion()) {
      itemOf(arrived.id)?.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], SLIDE);
    }
    if (to !== index) {
      rememberPlaces();
      onMove(arrived.id, to);
    }
  }, [tabs]);

  return { drag, pointerDown, pointerMove, pointerUp, pointerCancel, lostPointerCapture, clickCapture, moveWithKeys };
}
