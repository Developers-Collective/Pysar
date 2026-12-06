// Timing and flight geometry for the paste sheet's cards. Confirmation starts
// a background job. The cards finish their flight before the sheet shows a
// result or closes, even when the host finishes sooner.

// FLY_MS is the time for all cards to fly into the well, staggered starts
// included. The results wait for the flight even if the host is faster.
import type { Point } from "./stackMagnet";

export const FLY_MS = 780;

// How long the sheet's leave animation runs before the sheet closes. It
// matches the leave and sink animations in Sheet.module.css.
export const LEAVE_MS = 150;

export const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

/** Offset from the stack's center to the well's center. */
export function flightOf(stack: HTMLElement | null, well: HTMLElement | null): Point | null {
  if (!stack || !well) {
    return null;
  }

  const from = stack.getBoundingClientRect();
  const to = well.getBoundingClientRect();
  return {
    x: to.left + to.width / 2 - (from.left + from.width / 2),
    y: to.top + to.height / 2 - (from.top + from.height / 2),
  };
}
