import { clamp } from '../../common';
import { rgbOf } from '../trackColors';
import { anonymous, gridLines, isBlackKey, keyName, visibleNotes, type ScoreModel, type ScoreNote, type ScoreTrack } from './scoreModel';

// Canvas drawing for ScoreView.tsx: lanes, the ruler and the navigator. ScoreView updates a Live
// object on every render and requests a frame. The frame reads Live at draw time and never
// draws a stale render.


/** A lane's position and whether it's open as a piano roll. strip is the velocity strip's height, included in height. */
export interface Row { track: ScoreTrack; top: number; height: number; expanded: boolean; index: number; strip?: number }
export interface Playback { position: number | null; playing: boolean }
export const keysHeight = (row: Row) => row.height - (row.strip ?? 0);
/** Note-editing state for drawing: grid step in ticks, a note's written velocity, and the note
    whose end is under the pointer. */
export interface EditDrawing { step: number; velocity(index: number): number | null; edge: number | null }

/** Drawing state, refreshed every render and read when the frame draws. */
export interface Live {
  model: ScoreModel | null; rows: Row[]; width: number; zoom: number; left: number;
  selected: ReadonlySet<number>; cursorNotes: ReadonlySet<number>; changedNotes: ReadonlySet<number>;
  pulse: { notes: ReadonlySet<number>; at: number } | null; range: [number, number] | null; heard: Set<number> | null;
  playback: Playback; cursor: number;
  /** The hovered note plus those starting with it in its lane. */
  hover: ReadonlySet<number> | null;
  stale: boolean;
  intro: number; tween: { from: ScoreNote[]; at: number } | null;
  edit?: EditDrawing | null;
}

/** Resolved theme colors and font. Canvas can't read var(). */
export type Tokens = { tint: string; accent: string; dirty: string; foreground: string; font: string };
export function themeTokens(element: Element): Tokens {
  const css = getComputedStyle(element);
  return {
    tint: css.getPropertyValue('--shell-tint-rgb').trim() || '206 208 240', accent: css.getPropertyValue('--accent-rgb').trim() || '166 140 255',
    dirty: css.getPropertyValue('--shell-dirty').trim() || '#8fe3dc', foreground: css.getPropertyValue('--shell-foreground').trim() || '#ebe9f6',
    font: css.getPropertyValue('--font-ui').trim() || 'system-ui, sans-serif',
  };
}

/** A key's vertical geometry in a lane: a row when open, a thin bar at the key's height when closed. */
export function noteGeometry(row: Row, key: number): { y: number; h: number } {
  const { low, high } = row.track;
  const keys = high - low + 1;
  if (row.expanded) {
    const keyHeight = keysHeight(row) / keys;
    return { y: (high - key) * keyHeight + 0.5, h: Math.max(1, keyHeight - 1) };
  }
  const pad = 4, h = clamp(Math.floor((row.height - pad * 2) / keys * 1.6), 2, 4);
  const span = row.height - pad * 2 - h;
  return { y: pad + (keys > 1 ? (high - key) / (keys - 1) * span : span / 2), h };
}

function sized(canvas: HTMLCanvasElement, width: number, height: number, dpr: number) {
  const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; canvas.style.width = `${width}px`; }
  const context = canvas.getContext('2d')!;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}
const ease = (part: number) => 1 - Math.pow(1 - clamp(part, 0, 1), 3);

/** Draws one lane. Returns whether it needs another frame (for animations). */
export function drawLane(canvas: HTMLCanvasElement, row: Row, state: Live, tokens: Tokens, dpr: number, now: number): boolean {
  const model = state.model!, { width, zoom, left } = state;
  const height = row.height;
  const context = sized(canvas, width, height, dpr);
  const x = (seconds: number) => (seconds - left) * zoom;
  const right = left + width / zoom;
  let again = false;
  // Alternate lane shading. Open lanes get key stripes.
  if (row.index % 2) { context.fillStyle = `rgb(${tokens.tint} / 2%)`; context.fillRect(0, 0, width, height); }
  if (row.expanded) {
    const keys = row.track.high - row.track.low + 1, keyHeight = keysHeight(row) / keys;
    for (let key = row.track.low; key <= row.track.high; key++) {
      const y = (row.track.high - key) * keyHeight;
      if (isBlackKey(key)) { context.fillStyle = 'rgb(0 0 0 / 16%)'; context.fillRect(0, y, width, keyHeight); }
      if (key % 12 === 0) { context.fillStyle = `rgb(${tokens.tint} / 9%)`; context.fillRect(0, y + keyHeight - 0.5, width, 0.5); }
    }
  }
  // Shade the loop. Hatch past the cut of a pass that timed out.
  if (model.loop) {
    context.fillStyle = `rgb(${tokens.accent} / 5%)`;
    context.fillRect(x(model.loop.start), 0, x(model.loop.end) - x(model.loop.start), height);
    context.fillStyle = `rgb(${tokens.accent} / 45%)`;
    for (let y = 0; y < height; y += 4) context.fillRect(Math.round(x(model.loop.start)), y, 1, 2);
  }
  if (model.cut !== null) {
    context.fillStyle = `rgb(${tokens.tint} / 5%)`;
    context.fillRect(x(model.cut), 0, width - x(model.cut), height);
  }
  if (state.range) {
    context.fillStyle = `rgb(${tokens.tint} / 7%)`;
    context.fillRect(x(state.range[0]), 0, x(state.range[1]) - x(state.range[0]), height);
  }
  // Snap grid in open lanes, when its steps are far enough apart and finer than beats.
  const edit = state.edit ?? null;
  if (row.expanded && edit && edit.step > 1 && edit.step < model.barTicks / 4) {
    const stepPx = (model.timeAt(edit.step * 2) - model.timeAt(edit.step)) * zoom;
    if (stepPx >= 9) {
      context.fillStyle = `rgb(${tokens.tint} / 2.4%)`;
      for (let tick = Math.floor(model.tickAt(left) / edit.step) * edit.step; tick <= model.tickAt(right); tick += edit.step) {
        if (tick % (model.barTicks / 4) !== 0) context.fillRect(Math.round(x(model.timeAt(tick))), 0, 1, keysHeight(row));
      }
    }
  }
  for (const line of gridLines(model, left, right, zoom)) {
    context.fillStyle = line.beat === 1 ? `rgb(${tokens.tint} / ${row.expanded ? 9 : 6}%)` : `rgb(${tokens.tint} / 3%)`;
    context.fillRect(Math.round(x(line.at)), 0, 1, height);
  }
  context.fillStyle = `rgb(${tokens.tint} / 6%)`;
  context.fillRect(0, height - 1, width, 1);
  // Section labels in open lanes, where there's room.
  if (row.expanded) {
    context.font = `9px ${tokens.font}`;
    context.textBaseline = 'top';
    const sections = row.track.sections;
    const prefix = commonPrefix(sections.filter(mark => !anonymous(mark.name)).map(mark => mark.name!));
    const [r, g, b] = rgbOf(row.track.track);
    sections.forEach((mark, index) => {
      const at = x(mark.at), next = sections[index + 1] ? x(sections[index + 1]!.at) : width;
      if (next < 0 || at > width) return;
      context.fillStyle = `rgb(${r} ${g} ${b} / 22%)`;
      context.fillRect(Math.round(at), 0, 1, height);
      if (!anonymous(mark.name) && next - at > 34) {
        const name = mark.name!.length > prefix.length + 1 ? mark.name!.slice(prefix.length) : mark.name!;
        context.fillStyle = `rgb(${r} ${g} ${b} / 70%)`;
        context.fillText(name, Math.max(at, 0) + 4, 3, Math.max(10, next - Math.max(at, 0) - 8));
      }
    });
  }
  const notes = model.score.notes;
  const position = state.playback.position;
  const muted = state.heard ? !state.heard.has(row.track.track) : false;
  const [r, g, b] = rgbOf(row.track.track);
  const intro = state.intro ? ease((now - state.intro) / 520) : 1;
  if (intro < 1) again = true;
  const revealAt = left + (width / zoom) * intro;
  const tweenPart = state.tween ? ease((now - state.tween.at) / 170) : 1;
  if (state.tween && tweenPart < 1) again = true;
  const pulse = state.pulse && now - state.pulse.at < 1100 ? (now - state.pulse.at) / 1100 : null;
  if (pulse !== null) again = true;
  // Dropped notes get a short expanding ring.
  const settle = model.settle && now - model.settle.at < SETTLE_MS ? (now - model.settle.at) / SETTLE_MS : null;
  if (settle !== null) again = true;
  const rings: [number, number, number, number, string][] = [];
  const ghosts: [number, number, number, number, boolean][] = [];
  // Dim a stale score until the code checks out again.
  context.globalAlpha = state.stale ? 0.42 : 1;
  // Skip notes landing on the previous note's pixel, common when zoomed out.
  let lastX = -1, lastY = -1;
  for (const index of visibleNotes(model, row.track, left, right)) {
    const note = notes[index]!;
    if (note.at > revealAt) break;
    const hovered = state.hover?.has(index) ?? false;
    if ((note.end - note.at) * zoom < 1.5 && !state.selected.has(index) && !state.cursorNotes.has(index) && !state.changedNotes.has(index) && !hovered) {
      const px = Math.round(x(note.at)), py = Math.round(noteGeometry(row, note.key).y);
      if (px === lastX && py === lastY) continue;
      lastX = px; lastY = py;
    }
    let key = note.key, at = note.at, end = note.end;
    if (state.tween && tweenPart < 1) {
      const from = state.tween.from[index];
      if (from) { key = from.key + (note.key - from.key) * tweenPart; at = from.at + (note.at - from.at) * tweenPart; end = from.end + (note.end - from.end) * tweenPart; }
    }
    const geometry = noteGeometry(row, key);
    const x0 = x(at), w = Math.max(row.expanded ? 2 : 1.5, (end - at) * zoom - (row.expanded ? 1 : 0.5));
    // Ghost notes (pending or refused) draw as lightly filled outlines.
    if (note.ghost) { ghosts.push([x0, geometry.y, w, geometry.h, note.ghost === 'refused']); continue; }
    const loud = note.velocity / 127;
    const selected = state.selected.has(index), ringed = state.cursorNotes.has(index);
    const ahead = position !== null && note.at > position;
    const sounding = position !== null && note.at <= position && note.end > position;
    let alpha = row.expanded ? 0.36 + 0.64 * loud : 0.48 + 0.52 * loud;
    if (muted) alpha *= 0.3;
    if (selected || hovered) alpha = 1;
    context.fillStyle = ahead && !selected ? `rgb(${tokens.tint} / ${muted ? 10 : 24}%)` : `rgb(${r} ${g} ${b} / ${alpha})`;
    roundRect(context, x0, geometry.y, w, geometry.h, Math.min(row.expanded ? 2 : geometry.h / 2, w / 2));
    context.fill();
    if (sounding && !muted) {
      context.fillStyle = 'rgb(255 255 255 / 34%)';
      context.fill();
    }
    if (pulse !== null && state.pulse!.notes.has(index)) {
      context.fillStyle = `rgb(255 255 255 / ${(1 - pulse) * (1 - pulse) * 0.75})`;
      context.fill();
      rings.push([x0 - 2 - pulse * 3, geometry.y - 2 - pulse * 3, w + 4 + pulse * 6, geometry.h + 4 + pulse * 6, `rgb(${r} ${g} ${b} / ${(1 - pulse) * 0.9})`]);
    }
    if (row.expanded && w > 24 && geometry.h >= 7 && !ahead) {
      context.fillStyle = 'rgb(16 14 24 / 75%)';
      context.font = `600 ${Math.min(9, geometry.h)}px ${tokens.font}`;
      context.textBaseline = 'middle';
      context.fillText(keyName(note.key), x0 + 3, geometry.y + geometry.h / 2 + 0.5, w - 5);
    }
    if (selected) rings.push([x0 - 1, geometry.y - 1, w + 2, geometry.h + 2, 'rgb(255 255 255 / 92%)']);
    else if (ringed) rings.push([x0 - 1.5, geometry.y - 1.5, w + 3, geometry.h + 3, `rgb(${r} ${g} ${b})`]);
    else if (hovered && (state.hover?.size ?? 0) > 1) rings.push([x0 - 1, geometry.y - 1, w + 2, geometry.h + 2, `rgb(${tokens.tint} / 55%)`]);
    if (settle !== null && model.settle!.notes.has(index)) {
      const open = ease(settle) * 4;
      rings.push([x0 - 1 - open, geometry.y - 1 - open, w + 2 + open * 2, geometry.h + 2 + open * 2, `rgb(255 255 255 / ${0.7 * (1 - settle)})`]);
    }
    // Highlight the hovered note's end handle. Dragging it changes the length.
    if (row.expanded && edit?.edge === index && w > 6) {
      context.fillStyle = 'rgb(255 255 255 / 85%)';
      context.fillRect(x0 + w - 2, geometry.y + 1, 1.5, Math.max(1, geometry.h - 2));
    }
    if (state.changedNotes.has(index)) {
      context.fillStyle = tokens.dirty;
      context.fillRect(x0, geometry.y + geometry.h + (row.expanded ? 0 : 1), Math.max(2, Math.min(w, 6)), 1.5);
    }
  }
  context.globalAlpha = 1;
  for (const [gx, gy, gw, gh, refused] of ghosts) {
    context.fillStyle = refused ? `rgb(${tokens.tint} / 10%)` : `rgb(${r} ${g} ${b} / 45%)`;
    roundRect(context, gx, gy, gw, gh, Math.min(2, gw / 2));
    context.fill();
    context.setLineDash([3, 2]);
    context.strokeStyle = refused ? `rgb(${tokens.tint} / 55%)` : 'rgb(255 255 255 / 80%)';
    context.lineWidth = 1;
    roundRect(context, gx + 0.5, gy + 0.5, gw - 1, gh - 1, 2);
    context.stroke();
    context.setLineDash([]);
  }
  for (const [rx, ry, rw, rh, color] of rings) {
    context.strokeStyle = color;
    context.lineWidth = 1;
    roundRect(context, rx + 0.5, ry + 0.5, rw - 1, rh - 1, 3);
    context.stroke();
  }
  if (row.expanded && row.strip) drawVelocities(context, row, state, tokens, x, left, right);
  return again;
}

const SETTLE_MS = 260;
/** A note's written velocity, or the in-progress edit's.

    The score's velocity can be lower when the track sets a velocity range. */
const velocityOf = (state: Live, note: ScoreNote, index: number) => note.edited || note.ghost ? note.velocity : state.edit?.velocity(index) ?? note.velocity;

/** Velocity bars under an open lane's keys, one per note. Picked notes are bright. */
function drawVelocities(context: CanvasRenderingContext2D, row: Row, state: Live, tokens: Tokens, x: (seconds: number) => number, left: number, right: number) {
  const model = state.model!, top = keysHeight(row), strip = row.strip!;
  const [r, g, b] = rgbOf(row.track.track);
  context.fillStyle = 'rgb(0 0 0 / 12%)';
  context.fillRect(0, top, state.width, strip);
  context.fillStyle = `rgb(${tokens.tint} / 8%)`;
  context.fillRect(0, top, state.width, 1);
  // Midline guide.
  context.fillStyle = `rgb(${tokens.tint} / 4%)`;
  context.fillRect(0, top + 3 + (strip - 6) / 2, state.width, 1);
  const muted = state.heard ? !state.heard.has(row.track.track) : false;
  const notes = model.score.notes;
  const barWidth = clamp(state.zoom * 0.012, 2, 4);
  let lastX = -10;
  const picked: number[] = [];
  for (const index of visibleNotes(model, row.track, left, right)) {
    const note = notes[index]!;
    if (state.selected.has(index) || state.hover?.has(index)) { picked.push(index); continue; }
    const at = Math.round(x(note.at));
    if (at - lastX < 1 && !note.ghost) continue;
    lastX = at;
    const velocity = velocityOf(state, note, index);
    const h = Math.max(1, (strip - 6) * velocity / 127);
    context.fillStyle = note.ghost ? 'rgb(255 255 255 / 55%)' : `rgb(${r} ${g} ${b} / ${muted ? 0.25 : 0.62})`;
    context.fillRect(at, top + strip - 3 - h, barWidth, h);
  }
  for (const index of picked) {
    const note = notes[index]!;
    const velocity = velocityOf(state, note, index);
    const h = Math.max(1, (strip - 6) * velocity / 127), at = Math.round(x(note.at));
    context.fillStyle = `rgb(${r} ${g} ${b})`;
    context.fillRect(at, top + strip - 3 - h, barWidth, h);
    context.fillStyle = state.selected.has(index) ? 'rgb(255 255 255 / 95%)' : 'rgb(255 255 255 / 60%)';
    context.fillRect(at - 1, top + strip - 3 - h, barWidth + 2, 1.5);
  }
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  context.beginPath();
  if (w < 3 || h < 3 || r < 0.75) { context.rect(x, y, w, h); return; }
  context.roundRect(x, y, w, h, r);
}

/** The names' common prefix, cut back to the last "_" or "-" so "BGM_Track_2" keeps "2" and not "_2". */
export function commonPrefix(names: string[]): string {
  if (names.length < 2) return '';
  let prefix = names[0]!;
  for (const name of names) while (!name.startsWith(prefix)) prefix = prefix.slice(0, -1);
  const cut = Math.max(prefix.lastIndexOf('_'), prefix.lastIndexOf('-'));
  return cut >= 3 ? prefix.slice(0, cut + 1) : '';
}

/** Draws the ruler: bar numbers (thinned to fit), beat ticks, the loop bracket and the picked range. */
export function drawRuler(canvas: HTMLCanvasElement, state: Live, tokens: Tokens, dpr: number) {
  const width = canvas.parentElement?.clientWidth ?? state.width, height = canvas.parentElement?.clientHeight ?? 22;
  const context = sized(canvas, width, height, dpr);
  const model = state.model;
  if (!model) return;
  const { zoom, left } = state;
  const x = (seconds: number) => (seconds - left) * zoom;
  if (state.range) {
    context.fillStyle = `rgb(${tokens.tint} / 12%)`;
    context.fillRect(x(state.range[0]), 0, x(state.range[1]) - x(state.range[0]), height);
    context.fillStyle = `rgb(${tokens.accent} / 80%)`;
    context.fillRect(Math.round(x(state.range[0])), 0, 1, height);
    context.fillRect(Math.round(x(state.range[1])) - 1, 0, 1, height);
  }
  if (model.loop) {
    context.fillStyle = `rgb(${tokens.accent} / 55%)`;
    context.fillRect(x(model.loop.start), height - 3, x(model.loop.end) - x(model.loop.start), 2);
  }
  const lines = gridLines(model, left, left + width / zoom, zoom);
  const barPx = (model.timeAt(model.barTicks * 2) - model.timeAt(model.barTicks)) * zoom;
  const every = [1, 2, 4, 8, 16, 32, 64, 128].find(step => step * barPx >= 34) ?? 256;
  context.font = `10px ${tokens.font}`;
  context.textBaseline = 'top';
  for (const line of lines) {
    const at = Math.round(x(line.at));
    if (line.beat === 1) {
      const labelled = (line.bar - 1) % every === 0;
      context.fillStyle = `rgb(${tokens.tint} / ${labelled ? 34 : 16}%)`;
      context.fillRect(at, labelled ? height - 9 : height - 6, 1, labelled ? 9 : 6);
      if (labelled) { context.fillStyle = `rgb(${tokens.tint} / 62%)`; context.fillText(String(line.bar), at + 3, 4); }
    } else {
      context.fillStyle = `rgb(${tokens.tint} / 12%)`;
      context.fillRect(at, height - 3, 1, 3);
    }
  }
  // Ticks along the bottom where the draft changed since the last apply.
  context.fillStyle = tokens.dirty;
  for (const index of state.changedNotes) {
    const note = model.score.notes[index];
    if (note) context.fillRect(Math.round(x(note.at)), height - 2, 2, 2);
  }
}

/** Draws the overview strip: the whole pass with one thin thread of notes per track. */
export function drawNavigator(canvas: HTMLCanvasElement, state: Live, tokens: Tokens, dpr: number) {
  const width = canvas.clientWidth || state.width, height = canvas.clientHeight || 18;
  const context = sized(canvas, width, height, dpr);
  const model = state.model;
  if (!model) return;
  const scale = width / model.scale;
  const rows = model.tracks.length;
  const h = Math.max(1, (height - 4) / Math.max(1, rows));
  model.tracks.forEach((track, index) => {
    const [r, g, b] = rgbOf(track.track);
    context.fillStyle = `rgb(${r} ${g} ${b} / 70%)`;
    let last = -1;
    for (const note of track.notes) {
      const each = model.score.notes[note]!;
      const at = Math.floor(each.at * scale);
      if (at === last) continue;
      last = at;
      context.fillRect(at, 2 + index * h, Math.max(1, (each.end - each.at) * scale), Math.max(1, h - (h > 2 ? 0.5 : 0)));
    }
  });
  if (model.loop) { context.fillStyle = `rgb(${tokens.accent} / 70%)`; context.fillRect(Math.round(model.loop.start * scale), 0, 1, height); }
}
