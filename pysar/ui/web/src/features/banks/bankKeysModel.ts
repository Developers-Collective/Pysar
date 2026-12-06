// Piano geometry, in white key widths. A black key lies over the white keys
// beside it.
import type { BankProgram } from "../../../shared/banks";
import { isBlackKey, KEYS, keyRegions, noteName, splitsVelocities } from "./banksModel";

export const BLACK_WIDTH = 0.64;

// A black key overlaps the preceding white key by this fraction of its width.
export const BLACK_OFFSET = 0.32;

interface PianoKeyPosition {
  key: number;
  black: boolean;
  left: number;
  width: number;
}

/** Key positions and total strip width, measured in white key widths. */
export const PIANO_KEYS: {
  keys: readonly PianoKeyPosition[];
  width: number;
} = (() => {
  let whites = 0;
  const keys = Array.from({ length: KEYS }, (_, key) => {
    const black = isBlackKey(key);
    return black
      ? { key, black, left: whites - BLACK_OFFSET, width: BLACK_WIDTH }
      : {
          key,
          black,
          left: whites++,
          width: 1,
        };
  });
  return { keys, width: whites };
})();

/** Initial white key width in pixels before fitting a program's range. */
export const DEFAULT_WHITE = 13;

/** Widest white key in px. An octave is about 400 px then. */
export const MAX_WHITE = 56;

// Keep white keys at least 4 px wide even in a narrow window.
export const MIN_WHITE = 4;

// Fitting shows at least an octave with one key of room on each side.
export const FIT_KEYS = 12;

export const FIT_ROOM = 1;

/**
 * The x in px where key's column starts, on a strip whose white keys are
 * white px wide. Key 128 gives the strip's end.
 *
 * Columns follow the top of the keys. A black key's column is as wide as the
 * black key. A white key's column is the part that the black keys leave
 * free. A range of keys spans from its first key's edge to the edge of the
 * key after its last.
 */
export function keyEdge(key: number, white: number): number {
  if (key >= KEYS) {
    return PIANO_KEYS.width * white;
  }

  const own = PIANO_KEYS.keys[Math.max(0, key)]!;
  const before = PIANO_KEYS.keys[key - 1];
  return (!own.black && before?.black ? before.left + before.width : own.left) * white;
}

/** Find the key at x in pixels, given a white key width of white pixels. */
export function keyAt(x: number, white: number): number {
  if (x < 0) {
    return 0;
  }

  for (let key = 0; key < KEYS; key++) {
    if (x < keyEdge(key + 1, white)) {
      return key;
    }
  }

  return KEYS - 1;
}

/**
 * The column edge nearest x, as the key whose column starts there (0-128).
 * The edges of a dragged key range snap to it.
 */
export function nearestEdge(x: number, white: number): number {
  const key = keyAt(x, white);
  return x - keyEdge(key, white) > keyEdge(key + 1, white) - x ? key + 1 : key;
}

/**
 * white clamped to the zoom limits of a view width px wide. The narrowest
 * white key fills the view with the whole keyboard, but never goes below
 * MIN_WHITE. The widest is MAX_WHITE.
 */
export function clampWhite(white: number, width: number): number {
  const least = Math.max(MIN_WHITE, width / PIANO_KEYS.width);
  return Math.max(least, Math.min(Math.max(least, MAX_WHITE), white));
}

/** Scale factor applied by each press of a keyboard zoom button. */
export const ZOOM_STEP = 1.5;

// Trackpad pinches arrive as Ctrl+wheel events and zoom faster than wheels.
export const PINCH_SPEED = 0.012;

export const WHEEL_SPEED = 0.004;

// Pixels per line for wheel events whose deltaMode is DOM_DELTA_LINE (1).
export const LINE_PIXELS = 16;

/** Compute the zoom factor for a Cmd/Ctrl+wheel event, capped at ZOOM_STEP. */
export function wheelZoom(event: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey" | "metaKey">): number {
  const pixels = event.deltaMode === 1 ? event.deltaY * LINE_PIXELS : event.deltaY;
  const most = Math.log(ZOOM_STEP);
  return Math.exp(
    Math.max(-most, Math.min(most, -pixels * (event.ctrlKey && !event.metaKey ? PINCH_SPEED : WHEEL_SPEED))),
  );
}

/** Clamp horizontal scroll to the keyboard bounds. All values are pixels. */
export const clampScroll = (scroll: number, white: number, width: number) =>
  Math.max(0, Math.min(PIANO_KEYS.width * white - width, scroll));

/**
 * Return the scroll offset that keeps the key under x fixed during zoom.
 * x is measured from the view's left edge. white and next are the old and new
 * white key widths. All values are pixels.
 */
export const zoomScroll = (scroll: number, x: number, white: number, next: number) => ((scroll + x) / white) * next - x;

/**
 * The white key width and scrollLeft that center keys in a view width px
 * wide. At least an octave shows, with one key of room on each side. Pass
 * null to fit the whole keyboard.
 */
export function fitKeys(keys: readonly [number, number] | null, width: number): { white: number; scroll: number } {
  let [low, high] = keys ?? [0, KEYS - 1];
  const short = FIT_KEYS - (high - low + 1);
  if (short > 0) {
    low -= Math.floor(short / 2);
    high += Math.ceil(short / 2);
  }
  low = Math.max(0, low - FIT_ROOM);
  high = Math.min(KEYS - 1, high + FIT_ROOM);
  const span = keyEdge(high + 1, 1) - keyEdge(low, 1);
  const white = clampWhite(width / span, width);
  const scroll = keyEdge(low, white) - (width - span * white) / 2;
  return { white, scroll: clampScroll(scroll, white, width) };
}

/**
 * A key's label like "C4" when white keys are white px wide. C keys always
 * get one. Other white keys get one from 22 px on. Otherwise return null.
 */
export function keyLabel(key: number, white: number): string | null {
  if (isBlackKey(key)) {
    return null;
  }

  return key % 12 === 0 || white >= 22 ? noteName(key) : null;
}

/**
 * The index of the region that key moves to from the region at index.
 *
 * Left and right go to the next key range on that side. There they pick the
 * region nearest in velocity. Up and down go to the louder or softer region
 * of the same keys. In a program that doesn't split by velocity, up and down
 * move like left and right. Home and End go to the first and last region.
 */
export function nextRegion(
  program: BankProgram,
  index: number,
  key: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End",
): number {
  const count = program.regions.length;
  if (!count) {
    return -1;
  }

  if (key === "Home") {
    return 0;
  }

  if (key === "End") {
    return count - 1;
  }

  const region = program.regions[index];
  if (!region) {
    return 0;
  }

  if (!splitsVelocities(program) && (key === "ArrowUp" || key === "ArrowDown")) {
    key = key === "ArrowUp" ? "ArrowLeft" : "ArrowRight";
  }
  const ranges = keyRegions(program);
  const place = ranges.findIndex(range => range.regions.includes(region));
  if (key === "ArrowUp" || key === "ArrowDown") {
    const layers = [...ranges[place]!.regions].sort((a, b) => a.velocities[0] - b.velocities[0]);
    const next = layers[layers.indexOf(region) + (key === "ArrowUp" ? 1 : -1)];
    return next ? program.regions.indexOf(next) : index;
  }
  const beside = ranges[place + (key === "ArrowRight" ? 1 : -1)];
  if (!beside) {
    return index;
  }

  const middle = (region.velocities[0] + region.velocities[1]) / 2;
  const nearest = [...beside.regions].sort(
    (a, b) =>
      Math.abs((a.velocities[0] + a.velocities[1]) / 2 - middle) -
      Math.abs((b.velocities[0] + b.velocities[1]) / 2 - middle),
  )[0]!;
  return program.regions.indexOf(nearest);
}
