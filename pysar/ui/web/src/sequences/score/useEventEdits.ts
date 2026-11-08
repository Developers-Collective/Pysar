import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { EditorView } from '@codemirror/view';
import { clamp } from '../../common';
import { formatEventValue, valueAt, valueOf, type EventModel, type EventStack, type EventStrip } from './eventLanesModel';
import { visibleNotes, type ScoreModel } from './scoreModel';
import { commandText, deleteLine, insertBefore, keyOfNote, setValue, type LineEdit } from './eventEdits';
import { snapTick } from './editing/noteOverlay';
import type { Ghost } from './eventLanesDrawing';
import type { EventLanesProps } from './EventLanes';

export const HIT_PX = 6;
const NOTICE_MS = 4200;
type Pending = Map<number, number | null>;
/** A value being typed for an existing or new event.

    x and y are in the stack's timeline. clientX and clientY are where it was opened, for notices. */
export interface Editing { index: number | null; stack: string; strip: string; at: number; anchor: number | null; x: number; y: number; clientX: number; clientY: number; text: string;
  /** Set for a new event placed at a tick (place) instead of before a line. */
  tick?: number; track?: number }
export const stackKey = (stack: EventStack) => stack.track === null ? 'player' : String(stack.track);

export interface EventEditsOptions {
  props: EventLanesProps;
  events: EventModel | null;
  model: ScoreModel;
  zoom: number; width: number;
  x(seconds: number): number;
  dragged: { index: number; value: number } | null;
  selected: { index: number; identity: string } | null;
  setSelected(selected: { index: number; identity: string } | null): void;
}

/** Event lane edits as code editor transactions: change, type, delete or insert a value.

    Until the edited code's score arrives, pending and ghosts hold the edits' results. */
export function useEventEdits({ props, events, model, zoom, width, x, dragged, selected, setSelected }: EventEditsOptions) {
  const [editing, setEditing] = useState<Editing | null>(null);
  // Cleared on commit so the blur after Enter doesn't commit twice.
  const typing = useRef<Editing | null>(null);
  const [pending, setPending] = useState<Pending>(() => new Map());
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [notice, setNotice] = useState<{ text: string; x: number; y: number } | null>(null);
  const noticeTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  /** An event's current value in the code: the pending edit's (null once deleted) or the score's.
      shownValue also reflects a drag in progress. */
  const codeValue = (index: number): number | null => {
    const event = events!.events[index]!;
    return pending.has(event.line) ? pending.get(event.line)! : valueOf(event);
  };
  const shownValue = (index: number): number | null => dragged?.index === index ? dragged.value : codeValue(index);

  function say(text: string, clientX: number, clientY: number) {
    window.clearTimeout(noticeTimer.current);
    setNotice({ text, x: clientX, y: clientY });
    noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  }

  function dispatch(edit: (view: EditorView) => { changes: { from: number; to: number; insert: string } | { from: number; to: number; insert: string }[] } | { error: string }, where: { x: number; y: number }): boolean {
    const view = props.editor?.();
    if (!view) { say('Open the code to edit events.', where.x, where.y); return false; }
    if (view.state.readOnly) { say('Changes are applying. Wait before editing.', where.x, where.y); return false; }
    const made = edit(view);
    if ('error' in made) { say(made.error, where.x, where.y); return false; }
    const before = view.state.doc;
    view.dispatch({ changes: made.changes, userEvent: 'input.event' });
    // A transaction filter may refuse it, like for code outside the shown sequence.
    return view.state.doc !== before;
  }
  function lineOf(view: EditorView, scoreLine: number) {
    const number = props.toLine(scoreLine);
    return number >= 1 && number <= view.state.doc.lines ? view.state.doc.line(number) : null;
  }
  const at = (line: { from: number }, edit: LineEdit) => ({ changes: { from: line.from + edit.from, to: line.from + edit.to, insert: edit.insert } });

  function commitValue(index: number, value: number, where: { x: number; y: number }) {
    const event = events!.events[index]!, kind = events!.kinds[event.kind];
    if (!kind) { say(`Value range unavailable for ${event.kind}. Edit it in the code.`, where.x, where.y); return; }
    if (value === codeValue(index)) return;
    const done = dispatch(view => {
      const line = lineOf(view, event.line);
      if (!line) return { error: 'Source line missing. Wait for the score to update.' };
      const result = setValue(line.text, event.text, kind.command, value, kind);
      return 'error' in result ? result : at(line, result.edit);
    }, where);
    if (done) { setPending(old => new Map(old).set(event.line, value)); props.onReveal(event.line); }
  }
  function commitDelete(index: number, where: { x: number; y: number }) {
    const event = events!.events[index]!;
    const done = dispatch(view => {
      const doc = view.state.doc, number = props.toLine(event.line);
      const result = deleteLine(n => n >= 1 && n <= doc.lines ? doc.line(n).text : undefined, doc.lines, number, event.text);
      if ('error' in result) return result;
      const line = doc.line(result.line);
      // Delete the line with its break: the following one, or the preceding one on the last line.
      return line.number < doc.lines ? { changes: { from: line.from, to: line.to + 1, insert: '' } }
        : { changes: { from: Math.max(0, line.from - 1), to: line.to, insert: '' } };
    }, where);
    if (done) {
      setPending(old => new Map(old).set(event.line, null));
      setSelected(null);
      const runs = events!.lineEvents.get(event.line)?.length ?? 1;
      if (runs > 1) say(`${runs} events removed.`, where.x, where.y);
    }
  }
  /** Where a new event at a time goes: before the first note or event of the track starting there.

      That line must run once in the pass. Otherwise the event would appear at every run. */
  function anchorAt(stack: EventStack, strip: EventStrip, seconds: number): { anchor: number | null; at: number; tick: number; existing: number | null; track?: number } | { error: string } {
    if (model.score.truncated) return { error: 'Score is incomplete. Add the command in the code.' };
    const slack = HIT_PX / zoom;
    // Player controls go into the track that already sets them, as tempo does.
    const track = stack.track ?? events!.events[strip.events[0]!]?.track ?? null;
    // Away from notes and events, snap to the grid and let placeLine split the wait there.
    // Near one, insert before it as below.
    if (props.place && track !== null) {
      const lane = model.byTrack.get(track);
      const nearNote = lane ? [...visibleNotes(model, lane, seconds - slack, seconds + slack)].some(index => Math.abs(model.score.notes[index]!.at - seconds) <= slack && !model.score.notes[index]!.ghost) : false;
      const nearEvent = events!.events.some(event => event.track === track && Math.abs(event.at - seconds) <= slack);
      if (!nearNote && !nearEvent) {
        const tick = snapTick(model.tickAt(seconds), props.step ?? 1);
        const there = strip.events.find(index => events!.events[index]!.track === track && events!.events[index]!.tick === tick) ?? null;
        if (there !== null) return { anchor: null, at: events!.events[there]!.at, tick, existing: there };
        return { anchor: null, at: model.timeAt(tick), tick, existing: null, track };
      }
    }
    const candidates: { at: number; tick: number; line: number }[] = [];
    if (track !== null) {
      const lane = model.byTrack.get(track);
      if (lane) for (const index of visibleNotes(model, lane, seconds - slack, seconds + slack)) {
        const note = model.score.notes[index]!;
        if (Math.abs(note.at - seconds) <= slack) candidates.push(note);
      }
    }
    for (const event of events!.events) if (event.track === track && Math.abs(event.at - seconds) <= slack) candidates.push(event);
    if (!candidates.length) return { error: `Double-click a note or event start on track ${track ?? 0} to add ${strip.meta.label.toLowerCase()}.` };
    const nearest = candidates.reduce((a, b) => Math.abs(a.at - seconds) <= Math.abs(b.at - seconds) ? a : b);
    const same = candidates.filter(each => each.tick === nearest.tick).sort((a, b) => a.line - b.line);
    const existing = strip.events.find(index => events!.events[index]!.tick === nearest.tick && events!.events[index]!.track === track) ?? null;
    const anchor = same[0]!;
    const runs = events!.lineRuns.get(anchor.line) ?? 0;
    if (existing === null && runs !== 1) return { error: `Line ${props.toLine(anchor.line)} runs ${runs} times; this event would affect each run. Add it in the code.` };
    return { anchor: anchor.line, at: nearest.at, tick: nearest.tick, existing };
  }
  function commitInsert(stack: EventStack, strip: EventStrip, anchor: number | null, seconds: number, value: number, where: { x: number; y: number }, tick?: number, track?: number) {
    const kind = events!.kinds[strip.kind];
    if (!kind) return;
    // Placed at a tick through placeLine.
    if (anchor === null) {
      if (tick === undefined || track === undefined || !props.place) return;
      const written = commandText(kind.command, value, kind);
      if ('error' in written) { say(written.error, where.x, where.y); return; }
      const placed = dispatch(() => {
        const planned = props.place!(track, tick, written.text);
        if (!planned.ok) return { error: planned.reason };
        const plays = planned.placed?.[0]?.plays ?? 1;
        if (plays > 1) return { error: `Track ${track} runs this code ${plays} times; this event would affect each run. Add it in the code.` };
        return { changes: planned.changes };
      }, where);
      if (placed) setGhosts(old => [...old, { track: stack.track, kind: strip.kind, at: seconds, value }]);
      return;
    }
    const done = dispatch(view => {
      const line = lineOf(view, anchor);
      if (!line) return { error: 'Source line missing. Wait for the score to update.' };
      const result = insertBefore(line.text, kind.command, value, kind);
      return 'error' in result ? result : at(line, result.edit);
    }, where);
    if (done) { setGhosts(old => [...old, { track: stack.track, kind: strip.kind, at: seconds, value }]); props.onReveal(anchor); }
  }
  /** Opens the value field for event `index`, or for a new event of `strip` at `seconds`.

      element must be inside the stack. The field goes into that stack's timeline. */
  function startEditing(stack: EventStack, strip: EventStrip | null, index: number | null, clientX: number, clientY: number, element: Element, seconds?: number, value?: number) {
    const timeline = element.closest<HTMLElement>('[data-score-events]')?.querySelector<HTMLElement>('[data-score-timeline]');
    if (!timeline) return;
    const box = timeline.getBoundingClientRect();
    let made: Editing;
    if (index !== null) {
      const event = events!.events[index]!;
      if (!event.editable) { say(`${event.text} uses an external value. Edit it in the code.`, clientX, clientY); return; }
      made = { index, stack: stackKey(stack), strip: event.kind, at: event.at, anchor: null, x: clientX - box.left, y: clientY - box.top, clientX, clientY,
        text: formatInput(event.kind, shownValue(index) ?? valueOf(event)) };
    } else {
      if (!strip || seconds === undefined) return;
      const found = anchorAt(stack, strip, seconds);
      if ('error' in found) { say(found.error, clientX, clientY); return; }
      if (found.existing !== null) { startEditing(stack, strip, found.existing, clientX, clientY, element); return; }
      const start = value ?? valueAt(events!, strip, found.at) ?? Math.round((strip.low + strip.high) / 2);
      made = { index: null, stack: stackKey(stack), strip: strip.kind, at: found.at, anchor: found.anchor, x: x(found.at), y: clientY - box.top, clientX, clientY,
        text: formatInput(strip.kind, start), ...(found.track !== undefined ? { tick: found.tick, track: found.track } : {}) };
    }
    typing.current = made;
    setEditing(made);
  }
  function finishEditing(keep: boolean) {
    const state = typing.current;
    typing.current = null;
    setEditing(null);
    if (!state || !keep) return;
    const stack = state.stack === 'player' ? events!.global : events!.stacks.get(Number(state.stack));
    const strip = stack?.strips.find(each => each.kind === state.strip);
    const value = parseInput(state.strip, state.text);
    const where = { x: state.clientX, y: state.clientY };
    if (value === null) { say(`Invalid ${state.strip.replace(/_/g, ' ')} value. Enter a supported value.`, where.x, where.y); return; }
    if (state.index !== null) commitValue(state.index, value, where);
    else if (stack && strip && (state.anchor !== null || state.tick !== undefined)) commitInsert(stack, strip, state.anchor, state.at, value, where, state.tick, state.track);
  }

  function onKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement || !selected) return;
    const index = selected.index, chosen = events!.events[index];
    if (!chosen) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const where = { x: box.left + clamp(x(chosen.at), 0, width), y: box.top + 8 };
    if (event.key === 'Backspace' || event.key === 'Delete') { event.preventDefault(); event.stopPropagation(); commitDelete(index, where); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setSelected(null); }
    else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault(); event.stopPropagation();
      if (!chosen.editable) { say(`${chosen.text} uses an external value. Edit it in the code.`, where.x, where.y); return; }
      const kind = events!.kinds[chosen.kind];
      const now = codeValue(index) ?? valueOf(chosen);
      if (kind) commitValue(index, clamp(now + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1), kind.min, kind.max), where);
    } else if (event.key === 'Enter') {
      event.preventDefault(); event.stopPropagation();
      const stack = events!.global?.chips.some(chip => chip.events.includes(index)) || events!.global?.strips.some(strip => strip.events.includes(index))
        ? events!.global : events!.stacks.get(chosen.track);
      if (stack) startEditing(stack, null, index, where.x, where.y + 6, event.currentTarget);
    }
  }
  return { editing, setEditing, typing, pending, setPending, ghosts, setGhosts, notice, codeValue, shownValue, say, commitValue, startEditing, finishEditing, onKey };
}

/** Parses typed input: a number (hex too), a note name for porta, C/L12/R5 for pan, or on/off. */
function parseInput(kind: string, text: string): number | null {
  const typed = text.trim().replace(/^−/, '-').replace(/^\+/, '');
  if (/^-?\d+$/.test(typed)) return Number(typed);
  if (/^0x[0-9a-f]+$/i.test(typed)) return parseInt(typed.slice(2), 16);
  if (kind === 'porta') return keyOfNote(typed.replace('♯', '#'));
  if (kind === 'pan' || kind === 'init_pan') {
    const pan = /^([lrc])\s*(\d*)$/i.exec(typed);
    if (pan) return pan[1]!.toLowerCase() === 'c' ? 64 : 64 + (pan[1]!.toLowerCase() === 'l' ? -1 : 1) * Number(pan[2] || 0);
  }
  if (/^(on|off)$/i.test(typed)) return /^on$/i.test(typed) ? 1 : 0;
  const mute = ['off', 'no stop', 'release', 'stop'].indexOf(typed.toLowerCase());
  if (kind === 'mute' && mute >= 0) return mute;
  return null;
}
function formatInput(kind: string, value: number): string {
  if (kind === 'porta' || kind === 'pan' || kind === 'init_pan') return formatEventValue(kind, value).replace('♯', '#');
  return String(value);
}
