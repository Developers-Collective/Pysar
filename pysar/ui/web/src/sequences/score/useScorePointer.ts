import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { clamp, plural } from '../../common';
import { formatPlaybackTime as time } from '../../sounds/playerTime';
import { barOf, chordOf, formatLines, keyName, visibleNotes, type ScoreModel } from './scoreModel';
import { noteGeometry, type Live, type Row } from './scoreDrawing';
import type { GestureContext, NoteGestures } from './editing/noteGestures';
import type { NoteOverlay } from './editing/noteOverlay';
import type { ScoreViewProps } from './ScoreView';

const NOTE_HIT = 4;
// Notes starting within this many pixels count as one chord in the hover hint.
const CHORD_PX = 2;
const MOST_KEYS = 8;
export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface ScorePointerOptions {
  props: ScoreViewProps;
  model: ScoreModel | null;
  rows: Row[]; zoom: number; left: number; scale: number; width: number;
  /** Total height of the lanes. */
  total: number;
  size: { width: number };
  /** Snap grid step in ticks. */
  step: number;
  audition: boolean;
  root: React.RefObject<HTMLDivElement | null>;
  body: React.RefObject<HTMLDivElement | null>;
  rulerCanvas: React.RefObject<HTMLCanvasElement | null>;
  marquee: React.RefObject<HTMLDivElement | null>;
  tooltip: React.RefObject<HTMLDivElement | null>;
  live: React.RefObject<Live>;
  gestures: React.RefObject<NoteGestures>;
  setDragOverlay(overlay: NoteOverlay | null): void;
  setRange(range: [number, number] | null): void;
  setCursor(at: number): void;
  seekOrSet(at: number): void;
  requestDraw(): void;
}

/** Pointer handling for the score: hover hints plus presses and drags in the lanes and on the ruler. */
export function useScorePointer(options: ScorePointerOptions) {
  const { props, model, rows, zoom, left, scale, width, total, size, step, audition, root, body, rulerCanvas, marquee, tooltip, live, gestures,
    setDragOverlay, setRange, setCursor, seekOrSet, requestDraw } = options;
  // Without notes there's no lanes body. The ruler has the same horizontal geometry.
  const timeAtX = (clientX: number) => {
    const box = (body.current ?? rulerCanvas.current)?.getBoundingClientRect();
    return box ? clamp(left + (clientX - box.left) / zoom, 0, scale) : left;
  };
  function rowAtY(clientY: number): { row: Row; y: number } | null {
    const box = body.current?.getBoundingClientRect();
    if (!box) return null;
    const y = clientY - box.top;
    const row = rows.find(each => y >= each.top && y < each.top + each.height);
    return row ? { row, y: y - row.top } : null;
  }
  function hitNote(clientX: number, clientY: number): number | null {
    if (!model) return null;
    const found = rowAtY(clientY);
    if (!found) return null;
    const { row, y } = found;
    const at = timeAtX(clientX), slack = NOTE_HIT / zoom;
    let best: number | null = null, distance = Infinity;
    for (const index of visibleNotes(model, row.track, at - slack, at + slack)) {
      const note = model.score.notes[index]!;
      const geometry = noteGeometry(row, note.key);
      const dy = y < geometry.y ? geometry.y - y : y > geometry.y + geometry.h ? y - geometry.y - geometry.h : 0;
      const dx = at < note.at ? (note.at - at) * zoom : at > note.end ? (at - note.end) * zoom : 0;
      const d = dx + dy * 1.5;
      if (dy <= (row.expanded ? 1.5 : 5) && dx <= NOTE_HIT && d < distance) { distance = d; best = index; }
    }
    return best;
  }

  // Lane geometry for note gestures (editing/noteGestures.ts).
  function gestureContext(): GestureContext | null {
    if (!props.editing || !model) return null;
    return {
      model, editing: props.editing, rows, zoom, step, selected: props.selected, rowAt: rowAtY, timeAt: timeAtX, hit: hitNote,
      select: props.onSelect, audition: props.onAudition, auditioning: audition, preview: setDragOverlay, hint: showHint,
      reveal: index => { const note = model.score.notes[index]; if (note && !note.ghost) props.onReveal(note.line); }, reducedMotion: reducedMotion(),
    };
  }
  /** Shows a hint at the pointer, like what a drag will do or why it can't. */
  function showHint(text: string | null, clientX?: number, clientY?: number) {
    const element = tooltip.current;
    if (!element) return;
    if (!text || clientX === undefined || clientY === undefined) { element.hidden = true; return; }
    element.textContent = text;
    const box = root.current!.getBoundingClientRect();
    element.hidden = false;
    element.style.transform = `translate(${clamp(clientX - box.left + 14, 0, Math.max(0, size.width - element.offsetWidth - 4))}px, ${clientY - box.top + 16}px)`;
  }

  // Lane picking: click a note (⇧ toggles) or drag a box. Clicking empty space sets the play position.
  const drag = useRef<{ x: number; y: number; hit: number | null; moved: boolean; shift: boolean; id: number } | null>(null);
  function onBodyDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !model) return;
    root.current?.focus({ preventScroll: true });
    // Note gestures in open lanes take precedence over picking.
    const editing = gestureContext();
    if (editing && gestures.current.down(event, editing)) { hideTooltip(); setRange(null); return; }
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, hit: hitNote(event.clientX, event.clientY), moved: false, shift: event.shiftKey, id: event.pointerId };
    hideTooltip();
  }
  function onBodyMove(event: ReactPointerEvent<HTMLDivElement>) {
    const editing = gestureContext();
    if (editing && gestures.current.active) { gestures.current.move(event, editing); return; }
    const state = drag.current;
    if (!state) {
      const edge = gestures.current.edge;
      if (editing) gestures.current.hover(event, editing);
      if (edge !== gestures.current.edge) requestDraw();
      hover(event);
      return;
    }
    if (!state.moved && Math.hypot(event.clientX - state.x, event.clientY - state.y) < 4) return;
    state.moved = true;
    const box = body.current?.getBoundingClientRect(), element = marquee.current;
    if (!box || !element) return;
    const x0 = Math.min(state.x, event.clientX) - box.left, x1 = Math.max(state.x, event.clientX) - box.left;
    const y0 = Math.min(state.y, event.clientY) - box.top, y1 = Math.max(state.y, event.clientY) - box.top;
    element.hidden = false;
    Object.assign(element.style, { left: `${clamp(x0, 0, width)}px`, top: `${clamp(y0, 0, total)}px`, width: `${clamp(x1, 0, width) - clamp(x0, 0, width)}px`, height: `${clamp(y1, 0, total) - clamp(y0, 0, total)}px` });
  }
  // Also called on lostpointercapture. No pointerup follows then.
  function cancelBodyDrag() {
    drag.current = null;
    if (marquee.current) marquee.current.hidden = true;
    const editing = gestureContext();
    if (editing) gestures.current.cancel(editing);
  }
  function onBodyUp(event: ReactPointerEvent<HTMLDivElement>) {
    const editing = gestureContext();
    if (editing && gestures.current.active) { gestures.current.up(editing); return; }
    const state = drag.current;
    drag.current = null;
    if (!state || !model) return;
    if (marquee.current) marquee.current.hidden = true;
    if (!state.moved) {
      if (state.hit !== null) {
        const note = model.score.notes[state.hit]!;
        props.onSelect([state.hit], state.shift ? 'toggle' : 'replace');
        setRange(null);
        props.onReveal(note.line);
        if (audition) props.onAudition(note.track, note.key, note.velocity, note.end - note.at);
      } else {
        if (!state.shift) { props.onSelect([], 'replace'); setRange(null); }
        seekOrSet(timeAtX(event.clientX));
      }
      return;
    }
    // Notes inside the box. In open lanes the box also limits the key range.
    const box = body.current?.getBoundingClientRect();
    if (!box) return;
    const t0 = timeAtX(Math.min(state.x, event.clientX)), t1 = timeAtX(Math.max(state.x, event.clientX));
    const y0 = Math.min(state.y, event.clientY) - box.top, y1 = Math.max(state.y, event.clientY) - box.top;
    const picked: number[] = [];
    for (const row of rows) {
      if (row.top + row.height < y0 || row.top > y1) continue;
      for (const index of visibleNotes(model, row.track, t0, t1)) {
        const note = model.score.notes[index]!;
        const geometry = noteGeometry(row, note.key);
        const top = row.top + geometry.y, bottom = top + geometry.h;
        if (bottom >= y0 && top <= y1) picked.push(index);
      }
    }
    props.onSelect(picked, state.shift ? 'add' : 'replace');
    setRange(null);
    const first = picked.map(index => model.score.notes[index]!).sort((a, b) => a.at - b.at || a.line - b.line)[0];
    if (first) props.onReveal(first.line);
  }
  /** Hover hint for a note, also naming the notes starting with it in its lane (a chord, or one
      pixel's worth when zoomed out). All of them are highlighted. */
  function hover(event: ReactPointerEvent<HTMLDivElement>) {
    if (!model) return;
    const index = hitNote(event.clientX, event.clientY);
    const element = tooltip.current!;
    if (index === null) { hideTooltip(); return; }
    const chord = chordOf(model, index, Math.max(0.002, CHORD_PX / zoom));
    const key = chord.join();
    if ([...live.current.hover ?? []].join() !== key) { live.current.hover = new Set(chord); requestDraw(); }
    const note = model.score.notes[index]!;
    const where = `bar ${barOf(model, note.at)} · ${time(note.at)}`;
    // Editing info: how often its line plays, or why it can't be edited.
    const info = props.editing && !props.editing.off ? props.editing.info(index) : null;
    const timing = info && rowAtY(event.clientY)?.row.expanded ? props.editing!.can(index).time : true;
    const editHint = [info && info.plays > 1 ? `Plays ${info.plays}×${info.tracks.length > 1 ? ` on tracks ${info.tracks.join(', ')}` : ''} · editing changes all of them` : '',
      timing !== true ? timing : ''].filter(Boolean).join('\n');
    if (note.ghost) element.textContent = `${keyName(note.key)} · velocity ${note.velocity} · ${where} · line ${info?.line ?? '–'} · new, its score is on the way`;
    else if (chord.length === 1) element.textContent = `${keyName(note.key)} · velocity ${note.velocity} · ${where} · line ${props.toLine(note.line)}${editHint ? `\n${editHint}` : ''}`;
    else {
      const notes = chord.map(each => model.score.notes[each]!);
      const keys = [...new Set(notes.map(each => keyName(each.key)))];
      const velocities = notes.map(each => each.velocity), low = Math.min(...velocities), high = Math.max(...velocities);
      element.textContent = `${plural(chord.length, 'note')}: ${keys.slice(0, MOST_KEYS).join(' ')}${keys.length > MOST_KEYS ? ` +${keys.length - MOST_KEYS}` : ''}\n`
        + `velocity ${low === high ? low : `${low}–${high}`} · ${where} · ${formatLines(notes.map(each => props.toLine(each.line)))}${editHint ? `\n${editHint}` : ''}`;
    }
    const box = root.current!.getBoundingClientRect();
    element.hidden = false;
    element.style.transform = `translate(${clamp(event.clientX - box.left + 12, 0, Math.max(0, size.width - element.offsetWidth - 4))}px, ${event.clientY - box.top + 14}px)`;
  }
  function hideTooltip() {
    if (tooltip.current) tooltip.current.hidden = true;
    if (live.current.hover !== null) { live.current.hover = null; requestDraw(); }
  }

  // Ruler: click plays or seeks from there. Drag picks a time range and its notes.
  const rulerDrag = useRef<{ from: number; moved: boolean; x: number } | null>(null);
  function onRulerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !model) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    rulerDrag.current = { from: timeAtX(event.clientX), moved: false, x: event.clientX };
  }
  function onRulerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const state = rulerDrag.current;
    if (!state || (!state.moved && Math.abs(event.clientX - state.x) < 4)) return;
    state.moved = true;
    const at = timeAtX(event.clientX);
    setRange([Math.min(state.from, at), Math.max(state.from, at)]);
  }
  function onRulerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const state = rulerDrag.current;
    rulerDrag.current = null;
    if (!state || !model) return;
    if (!state.moved) { setRange(null); seekOrSet(state.from); return; }
    const at = timeAtX(event.clientX);
    const stretch: [number, number] = [Math.min(state.from, at), Math.max(state.from, at)];
    setRange(stretch); setCursor(stretch[0]);
    const picked = model.score.notes.flatMap((note, index) => note.at < stretch[1] && note.end > stretch[0] ? [index] : []);
    props.onSelect(picked, 'replace');
    const first = picked[0];
    if (first !== undefined) props.onReveal(model.score.notes[first]!.line);
  }
  return { timeAtX, hitNote, gestureContext, hideTooltip, onBodyDown, onBodyMove, onBodyUp, cancelBodyDrag,
    onBodyLeave: () => { if (!drag.current && !gestures.current.active) hideTooltip(); },
    onRulerDown, onRulerMove, onRulerUp, releaseRuler: () => { rulerDrag.current = null; } };
}
