import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatPlaybackTime as time } from '../../sounds/playerTime';
import { barOf, type ScoreModel } from './scoreModel';
import { themeTokens, type Row } from './scoreDrawing';
import { buildEvents, describeValue, formatEventValue, kindMeta, nearestEvent, programLabel, valueOf, type EventModel, type EventStack, type EventStrip, type ScoreEvent } from './eventLanesModel';
import type { EditorView } from '@codemirror/view';
import type { Outcome } from './editing/scoreEdits';
import { drawMarks, drawStack, MARKS_HEIGHT } from './eventLanesDrawing';
import { HIT_PX, stackKey, useEventEdits } from './useEventEdits';
import { EventStackView, type StackLanes } from './EventStackView';
import styles from './EventLanes.module.css';

// The score's automation-style event lanes. Each open track lane gets its controls underneath,
// and the player's own (tempo, main volume) sit under the ruler. One-off settings show as chips.
// Changing controls show as strips: a step line with dots, or a name per event.
//
// Each event is an MML command (SequenceScoreEvent). Plain-number values can be dragged or typed,
// ⌫ deletes the command, and double-clicking an empty spot inserts one. A new command needs a
// line that runs once in the pass. Every edit is a code editor transaction (eventEdits.ts), so
// undo, checking and Apply work as for typing. Until the new score arrives the lanes draw the
// edit's result themselves.

export interface EventLayout {
  events: EventModel | null;
  /** Height of a track's controls under its open lane. 0 when it has none. */
  heightOf(track: number): number;
  globalHeight: number;
  /** Total height of the controls for the given open lanes. The lanes get the rest. */
  room(open: Iterable<number>): number;
}

/** Event model and layout heights for ScoreView. */
export function useEventLanes(model: ScoreModel | null): EventLayout {
  return useMemo(() => {
    const events = model?.score.events?.length ? buildEvents(model.score) : null;
    const heightOf = (track: number) => events?.stacks.get(track)?.height ?? 0;
    const globalHeight = events?.global?.height ?? 0;
    return { events, heightOf, globalHeight, room: open => [...open].reduce((sum, track) => sum + heightOf(track), globalHeight) };
  }, [model]);
}

/** Shifts ScoreView's rows to make room for the global controls on top and each open lane's controls. */
export function spaceRows(rows: Row[], layout: EventLayout): Row[] {
  if (!layout.events) return rows;
  let shift = layout.globalHeight;
  return rows.map(row => {
    const moved = shift ? { ...row, top: row.top + shift } : row;
    if (row.expanded) shift += layout.heightOf(row.track.track);
    return moved;
  });
}
/** Bottom of the last lane, including its controls. */
export function rowsEnd(rows: Row[], layout: EventLayout): number {
  const last = rows.at(-1);
  return last ? last.top + last.height + (last.expanded ? layout.heightOf(last.track.track) : 0) : 0;
}

export interface EventLanesProps {
  layout: EventLayout; model: ScoreModel; rows: Row[];
  /** Pixels per second, seconds at the left edge and the timeline's width. */
  zoom: number; left: number; width: number;
  narrow: boolean; stale: boolean;
  editor?: () => EditorView | null;
  /** Maps a score line to the current text. */
  toLine(line: number): number;
  /** Reveals a score line in the code. */
  onReveal(line: number): void;
  /** Inserts a command into a track at a tick (ScoreEditor.placeLine). step is the snap grid. */
  place?: (track: number, tick: number, line: string) => Outcome;
  step?: number;
}

const identity = (event: ScoreEvent) => `${event.track}/${event.kind}/${event.tick}/${event.line}`;

export const EventLanes = memo(function EventLanes(props: EventLanesProps) {
  const { layout, model, rows, zoom, left, width } = props;
  const events = layout.events;
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const tooltip = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ index: number; identity: string } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [dragged, setDragged] = useState<{ index: number; value: number } | null>(null);
  // The dot being dragged. A ref because pointer events can outpace renders.
  const drag = useRef<{ index: number; strip: EventStrip; y: number; from: number; moved: boolean; value: number } | null>(null);
  const x = (seconds: number) => (seconds - left) * zoom;
  const { editing, setEditing, typing, pending, setPending, ghosts, setGhosts, notice, codeValue, shownValue, commitValue, startEditing, finishEditing, onKey }
    = useEventEdits({ props, events, model, zoom, width, x, dragged, selected, setSelected });

  // A new score contains the edits. Keep the selection on the same event if it survived.
  useEffect(() => {
    setPending(new Map()); setGhosts([]); setDragged(null); setHover(null);
    setSelected(old => {
      if (!old || !events) return null;
      const index = events.events.findIndex(event => identity(event) === old.identity);
      return index >= 0 ? { index, identity: old.identity } : null;
    });
  }, [events]);

  // Each stack draws on its own canvas, at most once per render.
  useLayoutEffect(() => {
    if (!events) return;
    const element = canvases.current.values().next().value as HTMLCanvasElement | undefined;
    const tokens = themeTokens(element ?? document.documentElement);
    const dpr = window.devicePixelRatio || 1;
    const all = [...(events.global ? [events.global] : []), ...rows.filter(row => row.expanded).map(row => events.stacks.get(row.track.track)).filter(Boolean) as EventStack[]];
    for (const stack of all) {
      const canvas = canvases.current.get(stackKey(stack));
      if (canvas) drawStack(canvas, stack, { events, model, zoom, left, width, selected: selected?.index ?? null, hover, shownValue, ghosts, stale: props.stale }, tokens, dpr);
    }
  });

  if (!events) return null;

  // Hit-test a stack: the strip and event under the pointer.
  function place(stack: EventStack, element: HTMLElement, clientX: number, clientY: number) {
    const box = element.getBoundingClientRect();
    const y = clientY - box.top, seconds = left + (clientX - box.left) / zoom;
    let top = 0;
    for (const strip of stack.strips) {
      if (y >= top && y < top + strip.height) {
        const index = nearestEvent(events!.events, strip.events, seconds, HIT_PX / zoom);
        return { strip, top, y: y - top, seconds, index: index !== null && pending.get(events!.events[index]!.line) === null ? null : index };
      }
      top += strip.height;
    }
    return null;
  }
  function hint(index: number, clientX: number, clientY: number, value?: number) {
    const event = events!.events[index]!, element = tooltip.current;
    if (!element) return;
    const name = kindMeta(event.kind).label;
    const shown = shownValue(index);
    const what = value !== undefined && value !== valueOf(event) ? `${formatEventValue(event.kind, valueOf(event))} → ${formatEventValue(event.kind, value)}`
      : shown !== null && shown !== valueOf(event) ? `${formatEventValue(event.kind, shown)} (edited)` : describeValue(event);
    const program = event.kind === 'program' ? programLabel(model.score, event.track, valueOf(event)) : null;
    const runs = events!.lineEvents.get(event.line)?.length ?? 1;
    const facts = [
      `${name} ${what}${program ? ` · ${program}` : ''}`,
      `track ${event.track} · bar ${barOf(model, event.at)} · ${time(event.at)} · line ${props.toLine(event.line)}${runs > 1 ? ` (sets it ${runs}× in the pass)` : ''}`,
      ...(event.ramp ? [`over ${event.ramp} ticks`] : []),
      event.editable ? (kindShape(event.kind) === 'step' ? 'Drag up or down, or double-click to type a value · ⌫ takes it out' : 'Double-click to type a value · ⌫ takes it out')
        : `${event.text}: its value is decided elsewhere, change it in the code · ⌫ takes it out`,
    ];
    element.textContent = facts.join('\n');
    element.hidden = false;
    element.style.transform = `translate(${Math.round(Math.min(clientX + 12, window.innerWidth - element.offsetWidth - 6))}px, ${Math.round(clientY + 16)}px)`;
  }
  const kindShape = (kind: string) => [...events.stacks.values(), ...(events.global ? [events.global] : [])].flatMap(stack => stack.strips).find(strip => strip.kind === kind)?.meta.shape ?? 'flag';
  function hideHint() { if (tooltip.current) tooltip.current.hidden = true; }

  function pick(index: number) {
    const event = events!.events[index]!;
    setSelected({ index, identity: identity(event) });
    props.onReveal(event.line);
  }

  const lanes: StackLanes = { events, model, width, narrow: props.narrow, stale: props.stale, selected, setSelected, hover, setHover, setDragged, drag, canvases,
    editing, setEditing, typing, x, shownValue, codeValue, place, hint, hideHint, pick, startEditing, finishEditing, commitValue, onKey };
  return <>
    {events.global && <EventStackView key={stackKey(events.global)} stack={events.global} style={{ height: events.global.height }} sticky lanes={lanes} />}
    {rows.map(row => {
      const stack = row.expanded ? events.stacks.get(row.track.track) : undefined;
      return stack ? <EventStackView key={stackKey(stack)} stack={stack} style={{ top: row.top + row.height, height: stack.height }} sticky={false} lanes={lanes} /> : null;
    })}
    {rows.map(row => !row.expanded && events.stacks.get(row.track.track)?.strips.length
      ? <canvas key={`marks-${row.track.track}`} className={styles.marks} aria-hidden="true" style={{ top: row.top + row.height - MARKS_HEIGHT }}
        ref={element => { if (element) drawMarks(element, events, events.stacks.get(row.track.track)!, zoom, left, width); }} /> : null)}
    <div className={styles.tooltip} ref={tooltip} hidden role="tooltip" />
    {notice && <div className={styles.notice} role="status" style={{ transform: `translate(${Math.round(Math.min(notice.x, window.innerWidth - 330))}px, ${Math.round(notice.y + 14)}px)` }}>{notice.text}</div>}
  </>;
});
