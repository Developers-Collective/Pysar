import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { TabDragSession } from "./tabDragHandlers";
import * as handlers from "./tabDragHandlers";
import type { Drag, TabDragOptions } from "./tabDragTypes";
import { useTabMotion } from "./useTabMotion";

/** Pointer handlers and render state for reordering or detaching tabs. */
export interface TabDrag {
  drag: Drag | null;
  pointerDown(event: ReactPointerEvent<HTMLDivElement>, id: string, index: number): void;
  pointerMove(event: ReactPointerEvent<HTMLDivElement>): void;
  pointerUp(event: ReactPointerEvent<HTMLDivElement>): void;
  pointerCancel(event: ReactPointerEvent<HTMLDivElement>): void;
  lostPointerCapture(event: ReactPointerEvent<HTMLDivElement>): void;
  clickCapture(event: ReactMouseEvent<HTMLDivElement>): void;
  moveWithKeys(id: string, to: number): void;
}

/**
 * Reorder tabs with the pointer or keyboard. Dragging a tab off the strip
 * moves it to a new or existing window.
 */
export function useTabDrag(options: TabDragOptions): TabDrag {
  const { tabs, order, press } = options;
  const [drag, setDrag] = useState<Drag | null>(null);
  const autoScroll = useRef(0);

  // Releasing a drag fires a click that mustn't select or close anything.
  const swallowClick = useRef(false);

  // Escape cancels a drag before the window's shortcuts see the key. The
  // effect runs after every render so the listener ends the current session.
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) {
      return;
    }

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || !press.current?.started) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      handlers.endDrag(session, false);
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  // Opening or closing a tab mid-drag cancels the drag. Once a leaving tab is
  // gone, clear the drag.
  useLayoutEffect(() => {
    if (press.current?.started && press.current.order !== order) {
      handlers.endDrag(session, false);
    }

    if (drag?.leaving && !tabs.some(tab => tab.id === drag.id)) {
      setDrag(null);
    }
  });

  useLayoutEffect(() => {
    return () => cancelAnimationFrame(autoScroll.current);
  }, []);

  const { itemOf, slotsNow, rememberPlaces, moveWithKeys } = useTabMotion(options, drag);
  const session: TabDragSession = {
    ...options,
    drag,
    setDrag,
    autoScroll,
    swallowClick,
    itemOf,
    slotsNow,
    rememberPlaces,
  };

  return {
    drag,
    pointerDown: (event, id, index) => handlers.pointerDown(session, event, id, index),
    pointerMove: event => handlers.pointerMove(session, event),
    pointerUp: event => handlers.pointerUp(session, event),
    pointerCancel: event => handlers.pointerCancel(session, event),
    lostPointerCapture: event => handlers.lostPointerCapture(session, event),
    clickCapture: event => handlers.clickCapture(session, event),
    moveWithKeys,
  };
}
