// The state and helpers that ScoreView.tsx's canvas drawing shares: lanes, the
// ruler and the navigator. ScoreView updates a Live object on every render and
// requests a frame. The frame reads Live at draw time and so never draws a
// stale render.

import { clamp } from "../../../core/common";
import { rgbOf } from "../trackColors";
import { type ScoreModel, type ScoreNote, type ScoreTrack } from "./scoreModel";

/**
 * A lane's position and whether it's open as a piano roll. strip is the
 * height of the velocity strip at the lane's bottom. height includes the
 * strip.
 */
export interface Row {
  track: ScoreTrack;
  top: number;
  height: number;
  expanded: boolean;
  index: number;
  strip?: number;
}

/** Playhead position in seconds and whether playback is active. */
export interface Playback {
  position: number | null;
  playing: boolean;
}

export const keysHeight = (row: Row) => row.height - (row.strip ?? 0);

/**
 * Note-editing state for drawing: grid step in ticks, a note's written
 * velocity, and the note whose end is under the pointer.
 */
export interface EditDrawing {
  step: number;
  velocity(index: number): number | null;
  edge: number | null;
}

/** Drawing state, refreshed every render and read when the frame draws. */
export interface Live {
  model: ScoreModel | null;
  rows: Row[];
  width: number;
  zoom: number;
  left: number;
  selected: ReadonlySet<number>;
  cursorNotes: ReadonlySet<number>;
  changedNotes: ReadonlySet<number>;
  pulse: { notes: ReadonlySet<number>; at: number } | null;
  range: [number, number] | null;
  heard: Set<number> | null;
  playback: Playback;
  cursor: number;

  /** The hovered note plus those starting with it in its lane. */
  hover: ReadonlySet<number> | null;
  stale: boolean;
  intro: number;
  tween: { from: ScoreNote[]; at: number } | null;
  edit?: EditDrawing | null;
}

/**
 * Resolved theme colors and font. Canvas can't read var().
 *
 * ring is what marks a picked note: white over dark lanes, the text color over
 * light ones. hole fills the dot of an event that can't be edited. shade is
 * tokens.css' --shade, the factor for the opacity of black overlays. tracks
 * are the 16 track colors.
 */
export type Tokens = {
  tint: string;
  accent: string;
  dirty: string;
  foreground: string;
  font: string;
  ring: string;
  hole: string;
  shade: number;
  tracks: [number, number, number][];
};

export function themeTokens(element: Element): Tokens {
  const css = getComputedStyle(element);
  const light = element.closest("[data-color-mode]")?.getAttribute("data-color-mode") === "light";
  const foreground = css.getPropertyValue("--shell-foreground").trim() || "#ebe9f6";
  return {
    tint: css.getPropertyValue("--shell-tint-rgb").trim() || "206 208 240",
    accent: css.getPropertyValue("--accent-rgb").trim() || "166 140 255",
    dirty: css.getPropertyValue("--shell-dirty").trim() || "#8fe3dc",
    foreground,
    font: css.getPropertyValue("--font-ui").trim() || "system-ui, sans-serif",
    ring: light ? [1, 3, 5].map(at => parseInt(foreground.slice(at, at + 2), 16)).join(" ") : "255 255 255",
    hole: light ? "rgb(255 255 255 / 90%)" : "rgb(16 14 24 / 80%)",
    shade: Number(css.getPropertyValue("--shade")) || 1,
    tracks: Array.from({ length: 16 }, (_, track) => {
      const channels = css.getPropertyValue(`--track-${track}-rgb`).trim().split(/\s+/).map(Number);
      return channels.length === 3 && channels.every(Number.isFinite)
        ? (channels as [number, number, number])
        : rgbOf(track);
    }),
  };
}

/**
 * A key's vertical geometry in a lane: a row when open, a thin bar at the key's
 * height when closed.
 */
export function noteGeometry(row: Row, key: number): { y: number; h: number } {
  const { low, high } = row.track;
  const keys = high - low + 1;
  if (row.expanded) {
    const keyHeight = keysHeight(row) / keys;
    return { y: (high - key) * keyHeight + 0.5, h: Math.max(1, keyHeight - 1) };
  }
  const pad = 4;
  const h = clamp(Math.floor(((row.height - pad * 2) / keys) * 1.6), 2, 4);
  const span = row.height - pad * 2 - h;
  return { y: pad + (keys > 1 ? ((high - key) / (keys - 1)) * span : span / 2), h };
}

export function sized(canvas: HTMLCanvasElement, width: number, height: number, dpr: number) {
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${width}px`;
  }
  const context = canvas.getContext("2d")!;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}

export const ease = (part: number) => 1 - Math.pow(1 - clamp(part, 0, 1), 3);

export function roundRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  context.beginPath();
  if (w < 3 || h < 3 || r < 0.75) {
    context.rect(x, y, w, h);
    return;
  }
  context.roundRect(x, y, w, h, r);
}
