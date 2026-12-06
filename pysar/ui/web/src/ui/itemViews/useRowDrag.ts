// Reordering a list's rows by dragging one. A line marks where the row would
// go, and the list scrolls while the pointer is near its top or bottom edge.
// Escape cancels. The list's menu and keys move rows too, for when a pointer
// isn't at hand.

import { type PointerEvent as ReactPointerEvent, type RefObject, useEffect, useRef, useState } from "react";

// How far in px the pointer travels before a press becomes a drag.
const SLOP = 4;

// The edge zone in px where a drag scrolls the list, and the step per move.
const SCROLL_EDGE = 28;
const SCROLL_STEP = 14;

/** Where a dragged row is and where it would go. */
export interface RowDragState {
  /** The dragged row's place in the list. */
  from: number;

  /** The place it would land at. The row count means after the last row. */
  place: number;
}

/** The pointer handlers to put on the element that scrolls the rows. */
export interface RowDragHandlers {
  onPointerDown(event: ReactPointerEvent<HTMLElement>): void;
  onPointerMove(event: ReactPointerEvent<HTMLElement>): void;
  onPointerUp(event: ReactPointerEvent<HTMLElement>): void;
  onPointerCancel(): void;
}

/** A list's pointer handlers and the marks its rows show during a drag. */
export interface RowDrag {
  handlers: RowDragHandlers;

  /** Whether the row at a place is the one being dragged. */
  dragged(at: number): boolean;

  /** The side of the row at a place where the drop line shows, if any. */
  mark(at: number, count: number): "before" | "after" | undefined;
}

/** A press on a row that becomes a drag once the pointer moves past SLOP. */
interface RowPress {
  pointer: number;
  y: number;
  from: number;
}

/**
 * Let the user drag a row of a list to another place.
 *
 * Put handlers on the element that scrolls the rows and give scroller as its
 * ref. rows selects the rows inside it. onMove receives the row's place and
 * the place it ends up at, both counted from 0. Pass enabled false while the
 * list's order doesn't allow moving, like while it is filtered.
 */
export function useRowDrag(
  scroller: RefObject<HTMLElement | null>,
  rows: string,
  enabled: boolean,
  onMove: (from: number, to: number) => void,
): RowDrag {
  const [drag, setDrag] = useState<RowDragState | null>(null);
  const press = useRef<RowPress | null>(null);

  // Escape cancels a drag.
  useEffect(() => {
    if (!drag) {
      return;
    }

    const cancel = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.stopPropagation();
        press.current = null;
        setDrag(null);
      }
    };

    window.addEventListener("keydown", cancel, true);

    return () => window.removeEventListener("keydown", cancel, true);
  }, [drag]);

  const rowsOf = (): HTMLElement[] => Array.from(scroller.current?.querySelectorAll<HTMLElement>(rows) ?? []);

  // Return the place in front of the first row whose middle is below y.
  function placeAt(y: number): number {
    const all = rowsOf();
    const at = all.findIndex(row => {
      const box = row.getBoundingClientRect();
      return y < box.top + box.height / 2;
    });

    return at < 0 ? all.length : at;
  }

  function end(): void {
    press.current = null;
    setDrag(null);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>): void {
    const target = event.target;
    const row = target instanceof Element ? target.closest<HTMLElement>(rows) : null;
    if (!enabled || event.button !== 0 || !event.isPrimary || !row) {
      return;
    }

    press.current = { pointer: event.pointerId, y: event.clientY, from: rowsOf().indexOf(row) };
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>): void {
    const pressed = press.current;
    const list = scroller.current;
    if (!pressed || pressed.pointer !== event.pointerId || !list) {
      return;
    }

    if (!drag && Math.abs(event.clientY - pressed.y) < SLOP) {
      return;
    }

    if (!drag) {
      list.setPointerCapture(event.pointerId);
    }

    const box = list.getBoundingClientRect();
    if (event.clientY < box.top + SCROLL_EDGE) {
      list.scrollTop -= SCROLL_STEP;
    } else if (event.clientY > box.bottom - SCROLL_EDGE) {
      list.scrollTop += SCROLL_STEP;
    }

    setDrag({ from: pressed.from, place: placeAt(event.clientY) });
  }

  function onPointerUp(event: ReactPointerEvent<HTMLElement>): void {
    if (drag && press.current?.pointer === event.pointerId) {
      // A row dropped behind itself stays where it is.
      const to = drag.place > drag.from ? drag.place - 1 : drag.place;
      if (to !== drag.from) {
        onMove(drag.from, to);
      }
    }

    end();
  }

  function mark(at: number, count: number): "before" | "after" | undefined {
    if (!drag || drag.place === drag.from || drag.place === drag.from + 1) {
      return undefined;
    }

    if (drag.place === at) {
      return "before";
    }

    return drag.place === count && at === count - 1 ? "after" : undefined;
  }

  return {
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: end },
    dragged: at => drag?.from === at,
    mark,
  };
}
