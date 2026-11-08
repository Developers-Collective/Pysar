import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { barOf, keyName, visibleNotes, type ScoreModel } from '../scoreModel';
import { clamp, isMac, plural } from '../../../common';
import { keysHeight, type Row } from '../scoreDrawing';
import { snapTick, type NoteOverlay } from './noteOverlay';
import type { Edit, NoteEditing } from './useNoteEditing';
import type { Outcome } from './scoreEdits';

// Pointer and keyboard note editing in open lanes (piano rolls).
//
// Drag vertically to change key or horizontally to move in time where the code allows it
// (scoreEdits.ts). Dragging the end changes length. ⌥-drag or the velocity strip changes velocity.
// ⌘-click or double-click on empty space draws a one-step note, ⌘-drag sets its length. Picked
// notes move together. A line that plays several times changes everywhere it plays, and the
// drag and its hint show that. The plan's preview draws during the drag. Release commits one
// code transaction. The grid snaps positions and ends, ⌥ while dragging disables it.
// Keys: ↑ ↓ semitone (⇧ octave). ← → one grid step. ⌫ delete. ⌘D duplicate after. ⌘A pick
// the track's notes. Undo goes through the code (useScoreUndo.ts).

export interface GestureContext {
  /** The drawn model, including overlay notes. */
  model: ScoreModel;
  editing: NoteEditing;
  rows: Row[];
  zoom: number;
  /** Grid step in ticks. 1 means no grid. */
  step: number;
  selected: ReadonlySet<number>;
  rowAt(clientY: number): { row: Row; y: number } | null;
  /** Seconds at a client x in the lanes. */
  timeAt(clientX: number): number;
  hit(clientX: number, clientY: number): number | null;
  select(notes: number[], mode: 'replace' | 'toggle' | 'add'): void;
  audition(track: number, key: number, velocity: number, seconds: number): void;
  auditioning: boolean;
  /** Sets the drag preview. null when the drag ends. */
  preview(overlay: NoteOverlay | null): void;
  hint(text: string | null, clientX?: number, clientY?: number): void;
  reveal(index: number): void;
  reducedMotion: boolean;
}

type Kind = 'move' | 'length' | 'velocity' | 'draw';
interface Gesture {
  kind: Kind; index: number | null; row: Row; targets: number[];
  /** Start point. rowY is the offset within the row. */
  x: number; y: number; rowY: number; moved: boolean; picked: boolean; shift: boolean;
  /** The grabbed or drawn note's tick, key, length and velocity. */
  tick: number; key: number; length: number; velocity: number;
  /** The drag started in the velocity strip. */
  strip: boolean;
  /** edit is the requested one, done the last feasible one and reason why edit isn't feasible. */
  edit: Edit | null; done: Edit | null; reason: string | null;
  /** Targets' lengths and velocities at drag start. */
  lengths: Map<number, number>; velocities: Map<number, number>;
  semitones: number; delta: number;
}

const DRAG_PX = 4, TIME_PX = 6, EDGE_PX = 5;
const keyHeightOf = (row: Row) => keysHeight(row) / (row.track.high - row.track.low + 1);
const keyAt = (row: Row, y: number) => clamp(row.track.high - Math.floor(y / keyHeightOf(row)), 0, 127);

export class NoteGestures {
  private gesture: Gesture | null = null;
  /** The note whose end handle is under the pointer. */
  edge: number | null = null;

  get active() { return this.gesture !== null; }

  /** Starts a gesture on press. Returns false to leave the press to the score's own picking. */
  down(event: ReactPointerEvent<HTMLElement>, context: GestureContext): boolean {
    const { editing, model } = context;
    if (event.button !== 0 || editing.off) return false;
    const found = context.rowAt(event.clientY);
    if (!found || !found.row.expanded) return false;
    const { row, y } = found;
    const strip = Boolean(row.strip) && y >= keysHeight(row);
    const index = strip ? this.barAt(context, row, event.clientX) : context.hit(event.clientX, event.clientY);
    const command = isMac() ? event.metaKey : event.ctrlKey;
    if (index === null) {
      if (!command || strip) return false;
      // Draw a new one-step note at the grid step and key under the pointer.
      const tick = snapTick(model.tickAt(context.timeAt(event.clientX)), context.step, 'floor');
      this.start(event, context, { kind: 'draw', index: null, row, targets: [], tick, key: keyAt(row, y), length: Math.max(context.step, 1) === 1 ? Math.max(1, model.score.timebase / 4) : context.step,
        velocity: editing.velocityFor(row.track.track), strip: false, picked: false });
      this.drawPreview(context);
      return true;
    }
    const note = model.score.notes[index]!;
    let targets: number[], picked = false;
    if (!context.selected.has(index)) {
      picked = true;
      targets = event.shiftKey ? [...context.selected, index] : [index];
      context.select([index], event.shiftKey ? 'add' : 'replace');
      context.reveal(index);
    } else targets = [...context.selected];
    const info = editing.info(index);
    const kind: Kind = strip || event.altKey ? 'velocity' : this.nearEnd(context, row, index, event.clientX) ? 'length' : 'move';
    this.start(event, context, { kind, index, row, targets, tick: note.tick, key: note.key, length: info?.length ?? 0, velocity: info?.velocity ?? note.velocity, strip, picked });
    // Held while the button is down (useAudition.ts).
    if (kind === 'move' && context.auditioning && !picked) context.audition(note.track, note.key, note.velocity, note.end - note.at);
    return true;
  }

  private start(event: ReactPointerEvent<HTMLElement>, context: GestureContext, part: Pick<Gesture, 'kind' | 'index' | 'row' | 'targets' | 'tick' | 'key' | 'length' | 'velocity' | 'strip' | 'picked'>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    const lengths = new Map<number, number>(), velocities = new Map<number, number>();
    for (const target of part.targets) {
      const info = context.editing.info(target), note = context.model.score.notes[target];
      if (info?.length !== null && info?.length !== undefined) lengths.set(target, info.length);
      velocities.set(target, info?.velocity ?? note?.velocity ?? 100);
    }
    const rowY = context.rowAt(event.clientY)?.y ?? 0;
    this.gesture = { ...part, x: event.clientX, y: event.clientY, rowY, moved: false, shift: event.shiftKey, edit: null, done: null, reason: null, lengths, velocities, semitones: 0, delta: 0 };
    context.hint(null);
  }

  move(event: ReactPointerEvent<HTMLElement>, context: GestureContext): boolean {
    const gesture = this.gesture;
    if (!gesture) { this.hover(event, context); return false; }
    if (!gesture.moved && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < DRAG_PX && gesture.kind !== 'draw') return true;
    gesture.moved = true;
    const { model, editing } = context, snap = event.altKey && gesture.kind !== 'velocity' ? 1 : context.step;
    let edit: Edit | null = null, label = '';
    if (gesture.kind === 'move') {
      const semitones = this.semitonesOf(gesture, context, event.clientY);
      let delta = 0;
      if (Math.abs(event.clientX - gesture.x) >= TIME_PX) {
        const moved = model.tickAt(context.timeAt(event.clientX)) - model.tickAt(context.timeAt(gesture.x));
        delta = snapTick(gesture.tick + moved, snap) - gesture.tick;
      }
      if (delta && gesture.index !== null) {
        const can = editing.can(gesture.index).time;
        if (can !== true) { gesture.reason = can; delta = 0; }
      }
      if (semitones !== gesture.semitones && context.auditioning) {
        const note = model.score.notes[gesture.index!]!;
        context.audition(note.track, clamp(gesture.key + semitones, 0, 127), note.velocity, Math.min(0.35, note.end - note.at));
      }
      gesture.semitones = semitones; gesture.delta = delta;
      edit = delta ? { kind: 'move', notes: gesture.targets, delta, semitones } : semitones ? { kind: 'transpose', notes: gesture.targets, semitones } : null;
      label = `${keyName(clamp(gesture.key + semitones, 0, 127))}${semitones ? ` (${semitones > 0 ? '+' : ''}${semitones})` : ''} · bar ${barOf(model, model.timeAt(gesture.tick + delta))}`
        + (delta ? ` · ${delta > 0 ? '+' : ''}${delta} ticks` : '');
    } else if (gesture.kind === 'length') {
      const end = snapTick(model.tickAt(context.timeAt(event.clientX)), snap);
      const length = Math.max(snap, end - gesture.tick, 1);
      const change = length - gesture.length;
      const values = new Map<number, number>();
      for (const [target, was] of gesture.lengths) values.set(target, Math.max(1, was + change));
      edit = change ? { kind: 'length', values } : null;
      label = `length ${length} ticks${this.inBeats(length, model)}`;
    } else if (gesture.kind === 'velocity') {
      let velocity: number;
      if (gesture.strip) {
        // Lanes can re-layout during the drag. Look up the track's current row.
        const row = context.rows.find(each => each.track.track === gesture.row.track.track) ?? gesture.row;
        const box = context.rowAt(event.clientY);
        const y = box && box.row.track.track === row.track.track ? box.y : gesture.rowY + (event.clientY - gesture.y);
        velocity = Math.round((1 - (y - keysHeight(row) - 3) / Math.max(1, row.strip! - 6)) * 127);
      } else velocity = gesture.velocity + Math.round((gesture.y - event.clientY) / 1.5);
      velocity = clamp(velocity, 1, 127);
      const factor = velocity / Math.max(1, gesture.velocity), values = new Map<number, number>();
      for (const [target, was] of gesture.velocities) values.set(target, target === gesture.index ? velocity : clamp(Math.round(was * factor), 1, 127));
      edit = velocity !== gesture.velocity || gesture.targets.length > 1 ? { kind: 'velocity', values } : null;
      label = `velocity ${velocity}${gesture.targets.length > 1 ? ` · ${plural(gesture.targets.length, 'note')} scaled` : ''}`;
    } else {
      const end = snapTick(model.tickAt(context.timeAt(event.clientX)), snap);
      gesture.length = Math.max(snap > 1 ? snap : 1, end - gesture.tick);
      const found = context.rowAt(event.clientY);
      if (found && found.row.track.track === gesture.row.track.track && found.y < keysHeight(found.row)) gesture.key = keyAt(found.row, found.y);
      this.drawPreview(context, event.clientX, event.clientY);
      return true;
    }
    this.update(gesture, context, edit, label, event.clientX, event.clientY);
    return true;
  }

  /** Previews the requested edit, or the last feasible one with a hint saying why. */
  private update(gesture: Gesture, context: GestureContext, edit: Edit | null, label: string, clientX: number, clientY: number) {
    const { editing } = context;
    gesture.edit = edit;
    let reason = gesture.kind === 'move' && gesture.delta === 0 ? gesture.reason : null;
    if (!edit) { gesture.done = null; context.preview(null); }
    else {
      const planned = editing.plan(edit);
      if (planned.ok) { gesture.done = edit; context.preview(editing.preview(planned)); }
      else reason = planned.reason;
    }
    const shared = this.shared(gesture, context);
    context.hint([label, reason, shared].filter(Boolean).join('\n'), clientX, clientY);
  }

  /** Hint like "Plays 13× · editing changes all of them" for lines that play more than once. */
  private shared(gesture: Gesture, context: GestureContext): string {
    let most = 0;
    const tracks = new Set<number>();
    for (const target of gesture.targets) {
      const info = context.editing.info(target);
      if (!info) continue;
      most = Math.max(most, info.plays);
      for (const track of info.tracks) tracks.add(track);
    }
    if (most <= 1) return '';
    return `Plays ${most}×${tracks.size > 1 ? ` on tracks ${[...tracks].join(', ')}` : ''} · editing changes all of them`;
  }

  private drawPreview(context: GestureContext, clientX?: number, clientY?: number) {
    const gesture = this.gesture!;
    const edit: Edit = { kind: 'insert', notes: [{ track: gesture.row.track.track, tick: gesture.tick, key: gesture.key, velocity: gesture.velocity, length: gesture.length }] };
    gesture.edit = edit;
    const planned = context.editing.plan(edit);
    const model = context.model;
    const at = model.timeAt(gesture.tick), end = model.timeAt(gesture.tick + gesture.length);
    if (planned.ok) {
      gesture.done = edit;
      context.preview(context.editing.preview(planned));
    } else {
      gesture.done = null;
      context.preview({ notes: new Map(), hidden: new Set(), added: [{ track: gesture.row.track.track, tick: gesture.tick, at, end, key: gesture.key, velocity: gesture.velocity, line: 1 }], at: 0, refused: true });
    }
    const where = `${keyName(gesture.key)} · bar ${barOf(model, at)} · ${gesture.length} ticks`;
    if (clientX !== undefined) context.hint([where, planned.ok ? this.sharedInsert(planned) : planned.reason].filter(Boolean).join('\n'), clientX, clientY);
  }

  private sharedInsert(planned: Outcome): string {
    if (!planned.ok || planned.added.length <= 1) return '';
    return `Its code plays ${planned.added.length}× · the note comes in every time`;
  }

  up(context: GestureContext): boolean {
    const gesture = this.gesture;
    if (!gesture) return false;
    this.gesture = null;
    context.hint(null);
    const { editing } = context;
    if (!gesture.moved && gesture.kind !== 'draw') {
      context.preview(null);
      if (gesture.index === null) return true;
      // Plain click: pick this note unless the press already did.
      if (!gesture.picked) context.select([gesture.index], gesture.shift ? 'toggle' : 'replace');
      context.reveal(gesture.index);
      const note = context.model.score.notes[gesture.index]!;
      if (context.auditioning && gesture.picked) context.audition(note.track, note.key, note.velocity, note.end - note.at);
      return true;
    }
    const edit = gesture.done;
    if (!edit) { context.preview(null); if (gesture.edit) context.hint(null); return true; }
    const settle = context.reducedMotion ? undefined : new Set(gesture.targets);
    const failed = editing.apply(edit, settle);
    context.preview(null);
    if (!failed && gesture.kind === 'draw' && context.auditioning) context.audition(gesture.row.track.track, gesture.key, gesture.velocity, 0.3);
    return true;
  }

  cancel(context: GestureContext) {
    if (!this.gesture) return false;
    this.gesture = null;
    context.preview(null);
    context.hint(null);
    return true;
  }

  /** Double-click on empty space in an open lane draws a one-step note. */
  doubleClick(event: ReactMouseEvent<HTMLElement>, context: GestureContext): boolean {
    const { editing, model } = context;
    if (editing.off) return false;
    const found = context.rowAt(event.clientY);
    if (!found || !found.row.expanded || found.y >= keysHeight(found.row) || context.hit(event.clientX, event.clientY) !== null) return false;
    const { row, y } = found;
    const tick = snapTick(model.tickAt(context.timeAt(event.clientX)), context.step, 'floor');
    const length = context.step > 1 ? context.step : Math.max(1, model.score.timebase / 4), key = keyAt(row, y), velocity = editing.velocityFor(row.track.track);
    const failed = editing.apply({ kind: 'insert', notes: [{ track: row.track.track, tick, key, velocity, length }] });
    if (failed) context.hint(failed, event.clientX, event.clientY);
    else if (context.auditioning) context.audition(row.track.track, key, velocity, 0.3);
    return true;
  }

  /** Handles note keys. Returns whether one acted. */
  key(event: ReactKeyboardEvent<HTMLElement>, context: GestureContext): boolean {
    const { editing, model, selected } = context;
    const command = isMac() ? event.metaKey : event.ctrlKey;
    if (event.key === 'Escape' && this.cancel(context)) return true;
    // ⌘Z and ⇧⌘Z are handled by useScoreUndo.ts.
    if (command && event.key.toLowerCase() === 'a') {
      // Pick all notes of the picked notes' tracks, else of the open lanes.
      const tracks = new Set(selected.size ? [...selected].map(index => model.score.notes[index]?.track) : context.rows.filter(row => row.expanded).map(row => row.track.track));
      const notes = context.rows.filter(row => tracks.has(row.track.track)).flatMap(row => row.track.notes);
      if (!notes.length) return false;
      context.select(notes, 'replace');
      return true;
    }
    if (!selected.size || editing.off) return false;
    const targets = [...selected].filter(index => model.score.notes[index] && !model.score.notes[index]!.hidden);
    if (!targets.length) return false;
    const say = (failed: string | null) => { if (failed) context.hint(null); };
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !command && !event.altKey) {
      const semitones = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1);
      const failed = editing.apply({ kind: 'transpose', notes: targets, semitones });
      const first = model.score.notes[targets[0]!]!;
      if (!failed && context.auditioning) context.audition(first.track, clamp(first.key + semitones, 0, 127), first.velocity, Math.min(0.35, first.end - first.at));
      say(failed);
      return true;
    }
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !command && !event.altKey) {
      const step = event.shiftKey ? model.barTicks : Math.max(1, context.step);
      say(editing.apply({ kind: 'move', notes: targets, delta: event.key === 'ArrowRight' ? step : -step, semitones: 0 }));
      return true;
    }
    if ((event.key === 'Backspace' || event.key === 'Delete') && !command) {
      const failed = editing.apply({ kind: 'remove', notes: targets });
      if (!failed) context.select([], 'replace');
      return true;
    }
    if (command && !event.shiftKey && event.key.toLowerCase() === 'd') {
      // Duplicate right after the selection's span, rounded to the grid.
      let first = Infinity, last = -Infinity;
      for (const index of targets) {
        const note = model.score.notes[index]!, length = editing.info(index)?.length ?? Math.round(model.tickAt(note.end) - model.tickAt(note.at));
        first = Math.min(first, note.tick); last = Math.max(last, note.tick + Math.max(1, length));
      }
      const step = Math.max(1, context.step), shift = Math.max(step, Math.ceil((last - first) / step) * step);
      editing.apply({ kind: 'duplicate', notes: targets, shift });
      return true;
    }
    return false;
  }

  /** Updates the cursor and end-handle highlight for what a press would do. */
  hover(event: ReactPointerEvent<HTMLElement>, context: GestureContext) {
    const element = event.currentTarget;
    let cursor = '', edge: number | null = null;
    if (!context.editing.off) {
      const found = context.rowAt(event.clientY);
      if (found?.row.expanded) {
        const strip = Boolean(found.row.strip) && found.y >= keysHeight(found.row);
        const index = strip ? this.barAt(context, found.row, event.clientX) : context.hit(event.clientX, event.clientY);
        if (index !== null) {
          if (strip || event.altKey) cursor = 'ns-resize';
          else if (this.nearEnd(context, found.row, index, event.clientX)) { cursor = 'ew-resize'; edge = index; }
          else cursor = 'grab';
        } else if ((isMac() ? event.metaKey : event.ctrlKey) && !strip) cursor = 'copy';
      }
    }
    if (element.style.cursor !== cursor) element.style.cursor = cursor;
    this.edge = edge;
  }

  private nearEnd(context: GestureContext, row: Row, index: number, clientX: number): boolean {
    const note = context.model.score.notes[index]!;
    const width = (note.end - note.at) * context.zoom;
    const time = context.timeAt(clientX);
    return width >= 10 && Math.abs((note.end - time) * context.zoom) <= EDGE_PX && row.expanded;
  }

  /** The note whose velocity bar is under the pointer. */
  private barAt(context: GestureContext, row: Row, clientX: number): number | null {
    const time = context.timeAt(clientX), slack = 5 / context.zoom;
    let best: number | null = null, distance = Infinity;
    for (const index of visibleNotes(context.model, row.track, time - slack, time + slack)) {
      const note = context.model.score.notes[index]!;
      const d = Math.abs(note.at - time) - (context.selected.has(index) ? slack / 2 : 0);
      if (Math.abs(note.at - time) <= slack && d < distance) { distance = d; best = index; }
    }
    return best;
  }

  private semitonesOf(gesture: Gesture, context: GestureContext, clientY: number): number {
    const semitones = Math.round((gesture.y - clientY) / keyHeightOf(gesture.row));
    // Clamp so every picked note stays within 0-127.
    let low = -127, high = 127;
    for (const target of gesture.targets) {
      const note = context.model.score.notes[target];
      if (!note) continue;
      low = Math.max(low, -note.key); high = Math.min(high, 127 - note.key);
    }
    return clamp(semitones, low, high);
  }

  private inBeats(ticks: number, model: ScoreModel): string {
    const beat = model.barTicks / 4;
    for (const [name, size] of [['♩', beat], ['♪', beat / 2], ['1/16', beat / 4], ['1/32', beat / 8]] as const) {
      const count = ticks / size;
      if (Number.isInteger(count) && count <= 16) return ` (${count === 1 ? '' : `${count}×`}${name})`;
    }
    return '';
  }
}
