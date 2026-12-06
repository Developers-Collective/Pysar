import { useCallback, useRef, useState } from "react";
import { dragWidth, isLabeled, restWidth, shownWidth, steppedWidth } from "../../core/workspace/navLayout";

interface NavResizeOptions {
  width: number;
  windowWidth: number;
  onWidth(width: number): void;
  onResizeActiveChange(active: boolean): void;
}

/** The sidebar width while resting or dragging its resize handle. */
export interface NavResize {
  /** Live width in px during an edge drag. Null while the nav rests. */
  drag: number | null;
  shownWidthNow: number;
  labeled: boolean;
  resizeActive(active: boolean): void;
  resize(requested: number): void;
}

/** Track live drag width separately from the saved resting width. */
export function useNavResize({ width, windowWidth, onWidth, onResizeActiveChange }: NavResizeOptions): NavResize {
  // Live width during an edge drag. restWidth() snaps it on release.
  const [drag, setDrag] = useState<number | null>(null);
  const dragging = useRef(false);
  const dragged = useRef<number | null>(null);

  const shownWidthNow = drag ?? shownWidth(width, windowWidth);
  const labeled = isLabeled(shownWidthNow);

  const onWidthRef = useRef(onWidth);
  onWidthRef.current = onWidth;
  const onActiveRef = useRef(onResizeActiveChange);
  onActiveRef.current = onResizeActiveChange;

  // The resize handle ends a drag when this callback changes. Refs keep it
  // stable while forwarding to the latest handlers. Repeated end notifications
  // must not save twice. A press without movement keeps the current width.
  const resizeActive = useCallback((active: boolean): void => {
    onActiveRef.current(active);
    if (active) {
      dragging.current = true;
      dragged.current = null;
      return;
    }

    if (!dragging.current) {
      return;
    }

    dragging.current = false;
    const width = dragged.current;
    dragged.current = null;
    setDrag(null);
    if (width !== null) {
      onWidthRef.current(restWidth(width));
    }
  }, []);

  function resize(requested: number): void {
    if (dragging.current) {
      const next = dragWidth(requested, windowWidth);
      dragged.current = next;
      setDrag(next);
    } else {
      onWidth(steppedWidth(shownWidthNow, requested));
    }
  }

  return { drag, shownWidthNow, labeled, resizeActive, resize };
}
