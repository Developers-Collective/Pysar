// Menu and card positions share the same window margin. An anchor can leave
// room for the control that opened the popup.

import { type Viewport, withinWindow } from "../../core/menuState";

/** Viewport coordinates of the control or pointer that opened a popup. */
export interface Anchor {
  x: number;
  y: number;

  /** Control's top edge in px. Overflowing cards open above this edge. */
  above?: number;
}

/** Place a card below the anchor, or above its control when it won't fit. */
export function placeNear(at: Anchor, width: number, height: number, viewport: Viewport): { x: number; y: number } {
  const below = withinWindow(at.x, at.y, width, height, viewport);
  if (at.above === undefined || below.y >= at.y) {
    return below;
  }

  return withinWindow(at.x, at.above - height, width, height, viewport);
}
