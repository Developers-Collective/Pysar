import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { clampScroll, clampWhite, DEFAULT_WHITE, fitKeys, wheelZoom, zoomScroll } from "./bankKeysModel";
import type { WaveDrop } from "./banksModel";

/** Shared horizontal layout passed from BankKeys to BankMap above it. */
export interface KeysLayout {
  white: number;
  drop: WaveDrop | null;
}

/**
 * Manage horizontal zoom (white-key width in px) and scroll anchoring for the
 * keyboard strip.
 *
 * Fits the active program's key range whenever view changes, and supports
 * trackpad pinch, Cmd/Ctrl+wheel zoom and horizontal wheel panning.
 */
export function useKeysZoom(scroll: RefObject<HTMLDivElement | null>, keys: [number, number] | null, view: string) {
  const [zoom, setZoom] = useState({ white: DEFAULT_WHITE, fitted: true });
  const [width, setWidth] = useState(0);
  const live = useRef({ ...zoom, keys });
  live.current.keys = keys;

  // Pending scrollLeft applied in layout effect once the new key width renders.
  const target = useRef<number | null>(null);

  const fit = useCallback(() => {
    const element = scroll.current;
    if (!element) {
      return;
    }

    const next = fitKeys(live.current.keys, element.clientWidth);
    target.current = next.scroll;
    live.current = { ...live.current, white: next.white, fitted: true };
    setZoom({ white: next.white, fitted: true });
  }, [scroll]);

  /** Zoom to white px per key while keeping x (or the center) in place. */
  const zoomTo = useCallback(
    (white: number, x?: number) => {
      const element = scroll.current;
      if (!element) {
        return;
      }

      const next = clampWhite(white, element.clientWidth);
      const from = target.current ?? element.scrollLeft;
      target.current = clampScroll(
        zoomScroll(from, x ?? element.clientWidth / 2, live.current.white, next),
        next,
        element.clientWidth,
      );
      live.current = { ...live.current, white: next, fitted: false };
      setZoom({ white: next, fitted: false });
    },
    [scroll],
  );

  useLayoutEffect(fit, [view, fit]);

  useLayoutEffect(() => {
    if (target.current === null || !scroll.current) {
      return;
    }

    scroll.current.scrollLeft = target.current;
    target.current = null;
  });

  useEffect(() => {
    const element = scroll.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
      if (live.current.fitted) {
        fit();
      } else if (clampWhite(live.current.white, element.clientWidth) !== live.current.white) {
        zoomTo(live.current.white, 0);
      }
    });

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [scroll, fit, zoomTo]);

  useEffect(() => {
    const element = scroll.current;
    if (!element) {
      return;
    }

    const offset = (clientX: number) => clientX - element.getBoundingClientRect().left;

    // WebKit fires both gesture* events and synthetic Ctrl+wheel events during
    // a trackpad pinch. Ignore wheel zoom while a gesture pinch is active.
    let pinch: number | null = null;

    const wheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (pinch === null) {
          zoomTo(live.current.white * wheelZoom(event), offset(event.clientX));
        }
        return;
      }

      if (
        event.shiftKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        element.scrollWidth <= element.clientWidth
      ) {
        return;
      }

      const editor = element.closest<HTMLElement>("[data-bank-editor]");
      if (editor && editor.scrollHeight > editor.clientHeight + 1) {
        return;
      }

      event.preventDefault();
      element.scrollLeft += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 16 : event.deltaY;
    };

    type Gesture = Event & { scale: number; clientX: number };

    const start = (event: Event): void => {
      event.preventDefault();
      pinch = live.current.white;
    };

    const change = (event: Event): void => {
      event.preventDefault();
      if (pinch !== null) {
        zoomTo(pinch * (event as Gesture).scale, offset((event as Gesture).clientX));
      }
    };

    const end = (event: Event): void => {
      event.preventDefault();
      pinch = null;
    };

    element.addEventListener("wheel", wheel, { passive: false });
    element.addEventListener("gesturestart", start);
    element.addEventListener("gesturechange", change);
    element.addEventListener("gestureend", end);

    return () => {
      element.removeEventListener("wheel", wheel);
      element.removeEventListener("gesturestart", start);
      element.removeEventListener("gesturechange", change);
      element.removeEventListener("gestureend", end);
    };
  }, [scroll, zoomTo]);

  return { ...zoom, width, fit, zoomTo };
}
