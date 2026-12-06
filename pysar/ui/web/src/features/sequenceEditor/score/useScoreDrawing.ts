import type { RefObject } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { type Live, themeTokens } from "./drawingModel";
import { drawLane } from "./scoreDrawing";
import { drawNavigator, drawRuler } from "./scoreOverviewDrawing";

/**
 * Draw the lanes, the ruler and the navigator at most once a frame.
 *
 * The hook asks for a frame after every render. It returns requestDraw for
 * changes that skip rendering, like a moving playhead. A lane with a running
 * animation asks for the next frame itself.
 */
export function useScoreDrawing(
  live: RefObject<Live>,
  root: RefObject<HTMLDivElement | null>,
  canvases: RefObject<Map<number, HTMLCanvasElement>>,
  rulerCanvas: RefObject<HTMLCanvasElement | null>,
  navigatorCanvas: RefObject<HTMLCanvasElement | null>,
  body: RefObject<HTMLDivElement | null>,
) {
  const frame = useRef(0);
  const requestDraw = () => {
    if (!frame.current) {
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        draw();
      });
    }
  };
  function draw() {
    const now = performance.now();
    const state = live.current;
    let again = false;
    const dpr = window.devicePixelRatio || 1;
    const tokens = themeTokens(root.current ?? document.documentElement);
    if (state.model) {
      for (const row of state.rows) {
        const canvas = canvases.current.get(row.track.track);
        if (canvas && drawLane(canvas, row, state, tokens, dpr, now)) {
          again = true;
        }
      }
    }
    if (rulerCanvas.current) {
      drawRuler(rulerCanvas.current, state, tokens, dpr);
    }
    if (navigatorCanvas.current) {
      drawNavigator(navigatorCanvas.current, state, tokens, dpr);
    }
    if (body.current) {
      body.current.dataset.pps = String(state.zoom);
      body.current.dataset.scroll = String(state.left * state.zoom);
    }
    if (again) {
      requestDraw();
    }
  }
  useLayoutEffect(() => {
    requestDraw();
  });
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    },
    [],
  );

  return { requestDraw };
}
