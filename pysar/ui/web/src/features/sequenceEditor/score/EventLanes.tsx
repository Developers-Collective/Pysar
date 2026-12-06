// Automation-style event lanes below each expanded track lane and under the
// global ruler. Edits dispatch CodeMirror transactions via eventEdits.ts.

import type { EditorView } from "@codemirror/view";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useColorMode } from "../../../core/settings/settings";
import { formatPlaybackTime as time } from "../../player/playerTime";
import { type Row, themeTokens } from "./drawingModel";
import styles from "./EventLanes.module.css";
import { EventStackView, type StackLanes } from "./EventStackView";
import type { Outcome } from "./editing/scoreEditTypes";
import { HIT_PX, stackKey } from "./eventInputModel";
import { drawMarks, drawStack, MARKS_HEIGHT } from "./eventLanesDrawing";
import {
  buildEvents,
  describeValue,
  type EventModel,
  type EventStack,
  type EventStrip,
  formatEventValue,
  kindMeta,
  nearestEvent,
  programLabel,
  type ScoreEvent,
  valueOf,
} from "./eventLanesModel";
import { barOf } from "./scoreLinesModel";
import { type ScoreModel } from "./scoreModel";
import {
  changedValue,
  editedValue,
  eventEditHint,
  eventFixedHint,
  eventPosition,
  eventRepetitions,
  rampLine,
} from "./scoreWords";
import { useEventEdits } from "./useEventEdits";

/** Positions and dimensions shared by event lane drawing and input. */
export interface EventLayout {
  events: EventModel | null;

  /** Height of a track's controls under its open lane. 0 when it has none. */
  heightOf(track: number): number;
  globalHeight: number;

  /** Whether song controls exist, including controls currently hidden. */
  hasGlobal: boolean;

  /**
   * The height that the controls take: the player's controls plus those of
   * the given open lanes. The lanes get the rest of the height.
   */
  room(open: Iterable<number>): number;
}

/**
 * The event model of a score and the heights of its controls, for ScoreView.
 * events is null when the score has no events. The song's controls take no
 * room while songShown is false.
 */
export function useEventLanes(model: ScoreModel | null, songShown: boolean): EventLayout {
  const built = useMemo(() => (model?.score.events?.length ? buildEvents(model.score) : null), [model]);
  return useMemo(() => {
    const events = built && !songShown ? { ...built, global: null } : built;
    const heightOf = (track: number) => events?.stacks.get(track)?.height ?? 0;
    const globalHeight = events?.global?.height ?? 0;
    return {
      events,
      heightOf,
      globalHeight,
      hasGlobal: Boolean(built?.global),
      room: open => [...open].reduce((sum, track) => sum + heightOf(track), globalHeight),
    };
  }, [built, songShown]);
}

/**
 * Move ScoreView's rows down to make room for the player's controls on top
 * and for the controls under each open lane.
 */
export function spaceRows(rows: Row[], layout: EventLayout): Row[] {
  if (!layout.events) {
    return rows;
  }

  let shift = layout.globalHeight;
  return rows.map(row => {
    const moved = shift ? { ...row, top: row.top + shift } : row;
    if (row.expanded) {
      shift += layout.heightOf(row.track.track);
    }
    return moved;
  });
}

/** Bottom of the last lane, including its controls. */
export function rowsEnd(rows: Row[], layout: EventLayout): number {
  const last = rows.at(-1);
  return last ? last.top + last.height + (last.expanded ? layout.heightOf(last.track.track) : 0) : 0;
}

/** Visible event lanes and their editing controls. */
export interface EventLanesProps {
  layout: EventLayout;
  model: ScoreModel;
  rows: Row[];

  /**
   * zoom is in px per second. left is the time in seconds at the left edge.
   * width is the timeline's width in px.
   */
  zoom: number;
  left: number;
  width: number;
  narrow: boolean;
  stale: boolean;
  editor?: () => EditorView | null;

  /** Turn a line number of the score into the same line of the current text. */
  toLine(line: number): number;

  /** Reveals a score line in the code. */
  onReveal(line: number): void;

  /**
   * Insert a command line into a track at a tick. ScoreEditor.placeLine does
   * the work. step is the snap grid.
   */
  place?: (track: number, tick: number, line: string) => Outcome;
  step?: number;
}

const identity = (event: ScoreEvent) => `${event.track}/${event.kind}/${event.tick}/${event.line}`;

interface EventValueDrag {
  index: number;
  strip: EventStrip;
  y: number;
  from: number;
  moved: boolean;
  value: number;
}

export const EventLanes = memo(function EventLanes(props: EventLanesProps) {
  // The canvases read the theme's colors when they draw. A change of the color
  // mode renders them again.
  useColorMode();
  const { layout, model, rows, zoom, left, width } = props;
  const events = layout.events;
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const tooltip = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ index: number; identity: string } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [dragged, setDragged] = useState<{ index: number; value: number } | null>(null);

  // The dot being dragged. A ref because pointer events can outpace renders.
  const drag = useRef<EventValueDrag | null>(null);
  const x = (seconds: number) => (seconds - left) * zoom;
  const {
    editing,
    setEditing,
    typing,
    pending,
    setPending,
    ghosts,
    setGhosts,
    notice,
    codeValue,
    shownValue,
    commitValue,
    startEditing,
    finishEditing,
    onKey,
  } = useEventEdits({ props, events, model, zoom, width, x, dragged, selected, setSelected });

  // A new score contains the edits. Keep the selection on the same event if it
  // survived.
  useEffect(() => {
    setPending(new Map());
    setGhosts([]);
    setDragged(null);
    setHover(null);
    setSelected(old => {
      if (!old || !events) {
        return null;
      }

      const index = events.events.findIndex(event => identity(event) === old.identity);
      return index >= 0 ? { index, identity: old.identity } : null;
    });
  }, [events]);

  // Each stack draws on its own canvas, at most once per render.
  useLayoutEffect(() => {
    if (!events) {
      return;
    }

    const element = canvases.current.values().next().value as HTMLCanvasElement | undefined;
    const tokens = themeTokens(element ?? document.documentElement);
    const dpr = window.devicePixelRatio || 1;
    const all = [
      ...(events.global ? [events.global] : []),
      ...(rows
        .filter(row => row.expanded)
        .map(row => events.stacks.get(row.track.track))
        .filter(Boolean) as EventStack[]),
    ];
    for (const stack of all) {
      const canvas = canvases.current.get(stackKey(stack));
      if (canvas) {
        drawStack(
          canvas,
          stack,
          {
            events,
            model,
            zoom,
            left,
            width,
            selected: selected?.index ?? null,
            hover,
            shownValue,
            ghosts,
            stale: props.stale,
          },
          tokens,
          dpr,
        );
      }
    }
  });

  if (!events) {
    return null;
  }

  // Hit-test a stack: the strip and event under the pointer.
  function place(stack: EventStack, element: HTMLElement, clientX: number, clientY: number) {
    const box = element.getBoundingClientRect();
    const y = clientY - box.top;
    const seconds = left + (clientX - box.left) / zoom;
    let top = 0;
    for (const strip of stack.strips) {
      if (y >= top && y < top + strip.height) {
        const index = nearestEvent(events!.events, strip.events, seconds, HIT_PX / zoom);
        return {
          strip,
          top,
          y: y - top,
          seconds,
          index: index !== null && pending.get(events!.events[index]!.line) === null ? null : index,
        };
      }
      top += strip.height;
    }
    return null;
  }
  function hint(index: number, clientX: number, clientY: number, value?: number) {
    const event = events!.events[index]!;
    const element = tooltip.current;
    if (!element) {
      return;
    }

    const name = kindMeta(event.kind).label;
    const shown = shownValue(index);
    const what =
      value !== undefined && value !== valueOf(event)
        ? changedValue(formatEventValue(event.kind, valueOf(event)), formatEventValue(event.kind, value))
        : shown !== null && shown !== valueOf(event)
          ? editedValue(formatEventValue(event.kind, shown))
          : describeValue(event);
    const program = event.kind === "program" ? programLabel(model.score, event.track, valueOf(event)) : null;
    const runs = events!.lineEvents.get(event.line)?.length ?? 1;
    const facts = [
      `${name} ${what}${program ? `: ${program}` : ""}`,
      eventPosition(
        event.track,
        barOf(model, event.at),
        time(event.at),
        props.toLine(event.line),
        runs > 1 ? eventRepetitions(runs) : "",
      ),
      ...(event.ramp ? [rampLine(event.ramp)] : []),
      event.editable ? eventEditHint(kindShape(event.kind) === "step") : eventFixedHint(event.text),
    ];
    element.textContent = facts.join("\n");
    element.hidden = false;
    element.style.transform = `translate(${Math.round(
      Math.min(clientX + 12, window.innerWidth - element.offsetWidth - 6),
    )}px, ${Math.round(clientY + 16)}px)`;
  }
  const kindShape = (kind: string) =>
    [...events.stacks.values(), ...(events.global ? [events.global] : [])]
      .flatMap(stack => stack.strips)
      .find(strip => strip.kind === kind)?.meta.shape ?? "flag";
  function hideHint() {
    if (tooltip.current) {
      tooltip.current.hidden = true;
    }
  }

  function pick(index: number) {
    const event = events!.events[index]!;
    setSelected({ index, identity: identity(event) });
    props.onReveal(event.line);
  }

  const lanes: StackLanes = {
    events,
    model,
    width,
    narrow: props.narrow,
    stale: props.stale,
    selected,
    setSelected,
    hover,
    setHover,
    setDragged,
    drag,
    canvases,
    editing,
    setEditing,
    typing,
    x,
    shownValue,
    codeValue,
    place,
    hint,
    hideHint,
    pick,
    startEditing,
    finishEditing,
    commitValue,
    onKey,
  };
  return (
    <>
      {events.global && (
        <EventStackView
          key={stackKey(events.global)}
          stack={events.global}
          style={{ height: events.global.height }}
          sticky
          lanes={lanes}
        />
      )}
      {rows.map(row => {
        const stack = row.expanded ? events.stacks.get(row.track.track) : undefined;
        return stack ? (
          <EventStackView
            key={stackKey(stack)}
            stack={stack}
            style={{
              top: row.top + row.height,
              height: stack.height,
            }}
            sticky={false}
            lanes={lanes}
          />
        ) : null;
      })}
      {rows.map(row =>
        !row.expanded && events.stacks.get(row.track.track)?.strips.length ? (
          <canvas
            key={`marks-${row.track.track}`}
            className={styles.marks}
            aria-hidden="true"
            style={{ top: row.top + row.height - MARKS_HEIGHT }}
            ref={element => {
              if (element) {
                drawMarks(element, events, events.stacks.get(row.track.track)!, zoom, left, width);
              }
            }}
          />
        ) : null,
      )}
      <div className={styles.tooltip} ref={tooltip} hidden role="tooltip" />
      {notice && (
        <div
          className={styles.notice}
          role="status"
          style={{
            transform:
              "translate(" +
              Math.round(Math.min(notice.x, window.innerWidth - 330)) +
              "px, " +
              Math.round(notice.y + 14) +
              "px)",
          }}
        >
          {notice.text}
        </div>
      )}
    </>
  );
});
