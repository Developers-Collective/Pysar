import { useEffect, useLayoutEffect, useState } from "react";
import { clamp } from "../../../core/common";
import type { Live, Playback } from "./drawingModel";
import type { ScoreModel } from "./scoreModel";
import type { ScorePrefs } from "./scoreViewTypes";

const HEADER_WIDE = 172;
const HEADER_NARROW = 64;
export const MAX_PPS = 2400;

/**
 * What useScoreViewport needs: the elements it measures, the drawing state
 * and the saved zoom and scroll in prefs.
 */
export interface ScoreViewportOptions {
  root: React.RefObject<HTMLDivElement | null>;
  lanesScroller: React.RefObject<HTMLDivElement | null>;
  body: React.RefObject<HTMLDivElement | null>;

  /**
   * The drawing state. The wheel listener is added once. It reads the current
   * zoom and scroll from here.
   */
  live: React.RefObject<Live>;
  playback: React.RefObject<Playback>;
  model: ScoreModel | null;
  prefs: ScorePrefs;
}

/**
 * The score's size, zoom in pixels per second and scroll position. The wheel
 * and the zoom buttons change them.
 *
 * zoomBy keeps the playhead in place when the playhead is in view. Otherwise
 * zoomBy zooms around the middle of the view.
 */
export function useScoreViewport({ root, lanesScroller, body, live, playback, model, prefs }: ScoreViewportOptions) {
  const [size, setSize] = useState({ width: 900, lanes: 220 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => {
      const width = root.current?.clientWidth ?? 900;
      const lanes = lanesScroller.current?.clientHeight ?? 220;
      setSize(old => (old.width === width && old.lanes === lanes ? old : { width, lanes }));
    });
    if (root.current) {
      observer.observe(root.current);
    }
    if (lanesScroller.current) {
      observer.observe(lanesScroller.current);
    }
    return () => observer.disconnect();
  }, []);
  const narrow = size.width < 720;
  const headerWidth = narrow ? HEADER_NARROW : HEADER_WIDE;
  const width = Math.max(80, size.width - headerWidth);
  const scale = model?.scale ?? 1;
  const fit = width / scale;
  const [pps, setPps] = useState<number | null>(prefs.pps);
  const zoom = clamp(pps ?? fit, fit, Math.max(fit, MAX_PPS));
  const fitted = zoom <= fit * 1.001;
  const [scroll, setScroll] = useState(prefs.scroll);
  const maxScroll = Math.max(0, scale - width / zoom);
  const left = fitted ? 0 : clamp(scroll, 0, maxScroll);

  // Pinch or Cmd/Ctrl+wheel zooms around the pointer, horizontal or Shift+wheel
  // pans in time, and vertical wheel scrolls overflowing lanes.
  useEffect(() => {
    const element = root.current;
    if (!element) {
      return;
    }

    const wheel = (event: WheelEvent) => {
      const state = live.current;
      if (!state.model || !(event.target instanceof Element) || !event.target.closest("[data-score-timeline]")) {
        return;
      }

      const box = body.current?.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const x = box ? clamp(event.clientX - box.left, 0, state.width) : state.width / 2;
        zoomTo(
          state.zoom * Math.exp(-event.deltaY * (event.ctrlKey && !event.metaKey ? 0.012 : 0.004)),
          state.left + x / state.zoom,
          x,
        );
        return;
      }
      const sideways =
        Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      const lanes = lanesScroller.current;
      const vertical = lanes && lanes.scrollHeight > lanes.clientHeight + 1;
      const delta = sideways || (!vertical ? event.deltaY : 0);
      if (!delta || state.width / state.zoom >= state.model.scale - 0.001) {
        return;
      }

      event.preventDefault();
      setScroll(old =>
        clamp(
          clamp(old, 0, state.model!.scale - state.width / state.zoom) + delta / state.zoom,
          0,
          state.model!.scale - state.width / state.zoom,
        ),
      );
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  function zoomTo(next: number, at: number, x: number) {
    const state = live.current;
    if (!state.model) {
      return;
    }

    const fitNow = state.width / state.model.scale;
    const value = clamp(next, fitNow, Math.max(fitNow, MAX_PPS));
    setPps(value <= fitNow * 1.001 ? null : value);
    setScroll(clamp(at - x / value, 0, Math.max(0, state.model.scale - state.width / value)));
  }
  const zoomBy = (factor: number) => {
    const position = playback.current.position;
    const at =
      position !== null && position >= left && position <= left + width / zoom ? position : left + width / zoom / 2;
    zoomTo(zoom * factor, at, (at - left) * zoom);
  };
  return {
    size,
    narrow,
    headerWidth,
    width,
    scale,
    pps,
    setPps,
    zoom,
    fitted,
    setScroll,
    maxScroll,
    left,
    zoomTo,
    zoomBy,
  };
}
