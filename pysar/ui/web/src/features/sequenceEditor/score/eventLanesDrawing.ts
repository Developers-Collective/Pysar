import type { Tokens } from "./drawingModel";
import {
  type EventModel,
  type EventStack,
  type EventStrip,
  formatEventValue,
  programLabel,
  STACK_PAD,
  valueY,
} from "./eventLanesModel";
import type { ScoreModel } from "./scoreModel";

export const MARKS_HEIGHT = 3;

// The space in px up to the next dot that a dot needs to show its value.
const LABEL_ROOM = 30;

/** A just-added event, drawn until the score that includes it arrives. */
export interface Ghost {
  track: number | null;
  kind: string;
  at: number;
  value: number;
}

/** The event lane appearance for one canvas frame. */
export interface DrawState {
  events: EventModel;
  model: ScoreModel;
  zoom: number;
  left: number;
  width: number;
  selected: number | null;
  hover: number | null;
  shownValue(index: number): number | null;
  ghosts: Ghost[];
  stale: boolean;
}

/** Draws a stack's strips: a step line with dots, or a name per event. */
export function drawStack(canvas: HTMLCanvasElement, stack: EventStack, state: DrawState, tokens: Tokens, dpr: number) {
  const { width } = state;
  const height = stack.height - stack.stripsTop - STACK_PAD;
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
  const color = stack.track === null ? tokens.accent : tokens.tracks[stack.track % 16]!.join(" ");
  context.globalAlpha = state.stale ? 0.45 : 1;
  let top = 0;
  for (const strip of stack.strips) {
    context.save();
    context.translate(0, top);
    context.beginPath();
    context.rect(0, 0, width, strip.height);
    context.clip();
    context.fillStyle = `rgb(${tokens.tint} / 5%)`;
    context.fillRect(0, 0, width, 1);
    if (strip.meta.shape === "step") {
      drawSteps(context, stack, strip, state, tokens, color);
    } else {
      drawFlags(context, stack, strip, state, tokens, color);
    }
    context.restore();
    top += strip.height;
  }
  context.globalAlpha = 1;
}

function firstShown(state: DrawState, list: number[]): number {
  // Binary search for the last event before the left edge. Its value holds into
  // the view.
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (state.events.events[list[mid]!]!.at < state.left) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return Math.max(0, lo - 1);
}

function drawSteps(
  context: CanvasRenderingContext2D,
  stack: EventStack,
  strip: EventStrip,
  state: DrawState,
  tokens: Tokens,
  color: string,
) {
  const { events, model, zoom, left, width } = state;
  const x = (seconds: number) => (seconds - left) * zoom;
  const y = (value: number) => valueY(strip, value);
  const meta = strip.meta;
  if (meta.center !== undefined && meta.center > strip.low && meta.center < strip.high) {
    context.fillStyle = `rgb(${tokens.tint} / 9%)`;
    for (let at = 0; at < width; at += 6) {
      context.fillRect(at, Math.round(y(meta.center)), 3, 1);
    }
  }
  const list = strip.events.filter(index => state.shownValue(index) !== null);
  const first = firstShown(state, list);

  // Each value holds until the next event. A ramped change slopes to its value.
  const points: [number, number][] = [];
  let current: number | null = null;
  for (let i = first; i < list.length; i++) {
    const index = list[i]!;
    const event = events.events[index]!;
    const value = state.shownValue(index)!;
    const at = x(event.at);
    if (current !== null) {
      points.push([at, y(current)]);
    }
    const next = list[i + 1] !== undefined ? events.events[list[i + 1]!]! : null;
    if (event.ramp && current !== null) {
      const end = model.timeAt(event.tick + event.ramp);
      const until = next ? Math.min(end, next.at) : end;
      const reached: number =
        end > event.at ? current + ((value - current) * (until - event.at)) / (end - event.at) : value;
      points.push([at, y(current)], [x(until), y(reached)]);
      current = reached;
      if (until >= end) {
        current = value;
      }
    } else {
      points.push([at, y(value)]);
      current = value;
    }
    if (at > width + 2) {
      break;
    }
  }
  if (current !== null) {
    points.push([Math.max(points.at(-1)?.[0] ?? 0, x(model.scale)), y(current)]);
  }
  if (points.length) {
    const base = y(
      meta.center !== undefined && meta.center >= strip.low && meta.center <= strip.high ? meta.center : strip.low,
    );
    context.beginPath();
    context.moveTo(points[0]![0], base);
    for (const [px, py] of points) {
      context.lineTo(px, py);
    }
    context.lineTo(points.at(-1)![0], base);
    context.closePath();
    context.fillStyle = `rgb(${color} / 8%)`;
    context.fill();
    context.beginPath();
    points.forEach(([px, py], i) => {
      if (i) {
        context.lineTo(px, py);
      } else {
        context.moveTo(px, py);
      }
    });
    context.strokeStyle = `rgb(${color} / 62%)`;
    context.lineWidth = 1.25;
    context.stroke();
  }

  // Dots where they don't overlap the previous one, and value labels where
  // there's room.
  context.font = `9px ${tokens.font}`;
  context.textBaseline = "middle";
  let lastX = -Infinity;
  for (let i = first; i < list.length; i++) {
    const index = list[i]!;
    const event = events.events[index]!;
    const value = state.shownValue(index)!;
    const at = x(event.at);
    if (at > width + 4) {
      break;
    }

    if (at < -4) {
      continue;
    }

    const selected = state.selected === index;
    const hovered = state.hover === index;
    const nextIndex = list[i + 1];
    const room = (nextIndex !== undefined ? x(events.events[nextIndex]!.at) : width) - at;

    // For overlapping dots keep the last one. Its value is the one that holds.
    if (at - lastX < 3 && !selected && !hovered && room < 3) {
      continue;
    }

    lastX = at;
    const py = y(value);
    if (typeof event.value !== "number" && event.value.length === 2) {
      // Random value: shade its range.
      context.fillStyle = `rgb(${color} / 30%)`;
      const a = y(event.value[0]!);
      const b = y(event.value[1]!);
      context.fillRect(Math.round(at), Math.min(a, b), 1, Math.abs(a - b) || 1);
    }
    context.beginPath();
    context.arc(at, py, selected ? 3.6 : hovered ? 3 : 2.3, 0, Math.PI * 2);
    if (event.editable) {
      context.fillStyle = selected ? `rgb(${tokens.ring} / 95%)` : `rgb(${color} / ${hovered ? 100 : 85}%)`;
      context.fill();
    } else {
      context.fillStyle = tokens.hole;
      context.fill();
      context.strokeStyle = `rgb(${color} / 85%)`;
      context.lineWidth = 1;
      context.stroke();
    }
    if (selected) {
      context.strokeStyle = `rgb(${color})`;
      context.lineWidth = 1.5;
      context.stroke();
    }
    const text = formatEventValue(event.kind, value);
    if (room >= LABEL_ROOM && strip.height >= 20 && context.measureText(text).width <= room - 8) {
      context.fillStyle = selected ? tokens.foreground : `rgb(${tokens.tint} / 58%)`;
      context.fillText(text, at + 5, py < strip.height / 2 ? py + 6 : py - 6);
    }
  }
  drawGhosts(context, stack, strip, state, color, y);
}

function drawFlags(
  context: CanvasRenderingContext2D,
  stack: EventStack,
  strip: EventStrip,
  state: DrawState,
  tokens: Tokens,
  color: string,
) {
  const { events, model, zoom, left, width } = state;
  const x = (seconds: number) => (seconds - left) * zoom;
  const list = strip.events.filter(index => state.shownValue(index) !== null);
  context.font = `10px ${tokens.font}`;
  context.textBaseline = "middle";
  let lastX = -Infinity;
  for (let i = firstShown(state, list); i < list.length; i++) {
    const index = list[i]!;
    const event = events.events[index]!;
    const value = state.shownValue(index)!;
    const at = Math.max(0, x(event.at));
    if (at > width) {
      break;
    }

    const selected = state.selected === index;
    const hovered = state.hover === index;
    const nextIndex = list[i + 1];
    const room = (nextIndex !== undefined ? x(events.events[nextIndex]!.at) : width) - at;
    if (at - lastX < 2 && !selected && !hovered && room < 2) {
      continue;
    }

    lastX = at;
    const label =
      event.kind === "program"
        ? `${value}${(name => (name ? ` ${name}` : ""))(programLabel(model.score, event.track, value))}`
        : formatEventValue(event.kind, value);
    if (selected || hovered) {
      context.fillStyle = `rgb(${color} / ${selected ? 26 : 14}%)`;
      context.fillRect(at, 2, Math.min(room - 2, label.length * 5.8 + 10), strip.height - 4);
    }
    context.fillStyle = `rgb(${color} / ${event.editable ? 80 : 45}%)`;
    context.fillRect(Math.round(at), 2, 1.5, strip.height - 4);

    // Truncate the name with an ellipsis. Drop it if even that doesn't fit.
    const fits = fitted(context, label, room - 9);
    if (fits) {
      context.fillStyle = selected ? tokens.foreground : `rgb(${color} / 88%)`;
      context.fillText(fits, at + 5, strip.height / 2 + 0.5);
    }
  }
  drawGhosts(context, stack, strip, state, color, () => strip.height / 2);
}

/**
 * Draw the marks along a closed lane's bottom. A pixel column where one of the
 * lane's controls changes gets a mark in the track's color.
 */
export function drawMarks(
  canvas: HTMLCanvasElement,
  events: EventModel,
  stack: EventStack,
  zoom: number,
  left: number,
  width: number,
) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(width * dpr));
  const h = Math.max(1, Math.round(MARKS_HEIGHT * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${width}px`;
  }
  const context = canvas.getContext("2d")!;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, MARKS_HEIGHT);

  // The track's color in the page's mode, from the theme tokens.
  const color =
    getComputedStyle(canvas)
      .getPropertyValue(`--track-${(stack.track ?? 0) % 16}-rgb`)
      .trim() || "188 154 232";
  context.fillStyle = `rgb(${color} / 45%)`;
  const seen = new Set<number>();
  for (const strip of stack.strips) {
    for (const index of strip.events) {
      const at = Math.round((events.events[index]!.at - left) * zoom);
      if (at < 0 || at > width || seen.has(at)) {
        continue;
      }

      seen.add(at);
      context.fillRect(at, 0, 1, MARKS_HEIGHT);
    }
  }
}

function fitted(context: CanvasRenderingContext2D, text: string, room: number): string | null {
  if (room <= 0) {
    return null;
  }

  if (context.measureText(text).width <= room) {
    return text;
  }

  for (let length = text.length - 1; length >= 3; length--) {
    const cut = `${text.slice(0, length).trimEnd()}…`;
    if (context.measureText(cut).width <= room) {
      return cut;
    }
  }
  return null;
}

function drawGhosts(
  context: CanvasRenderingContext2D,
  stack: EventStack,
  strip: EventStrip,
  state: DrawState,
  color: string,
  y: (value: number) => number,
) {
  for (const ghost of state.ghosts) {
    if (ghost.track !== stack.track || ghost.kind !== strip.kind) {
      continue;
    }

    const at = (ghost.at - state.left) * state.zoom;
    context.beginPath();
    context.setLineDash([2, 2]);
    context.arc(at, y(ghost.value), 3.2, 0, Math.PI * 2);
    context.strokeStyle = `rgb(${color})`;
    context.lineWidth = 1.2;
    context.stroke();
    context.setLineDash([]);
  }
}
