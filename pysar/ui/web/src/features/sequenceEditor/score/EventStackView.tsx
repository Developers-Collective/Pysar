import type { CSSProperties } from "react";
import { clamp } from "../../../core/common";
import { trackChannels } from "../trackColors";
import { Chips } from "./EventChips";
import styles from "./EventLanes.module.css";
import { type Editing } from "./eventEditTypes";
import { stackKey } from "./eventInputModel";
import {
  CHIPS_HEIGHT,
  type EventModel,
  type EventStack,
  type EventStrip,
  STACK_PAD,
  valueOf,
  yValue,
} from "./eventLanesModel";
import type { ScoreModel } from "./scoreModel";
import { SONG_TITLE, setupTitle, stripTitle, valueLabel } from "./scoreWords";

const DRAG_PX = 128;

interface EventPlacement {
  strip: EventStrip;
  top: number;
  y: number;
  seconds: number;
  index: number | null;
}

interface EventValueDrag {
  index: number;
  strip: EventStrip;
  y: number;
  from: number;
  moved: boolean;
  value: number;
}

/** The event lanes' state and callbacks that a stack uses. */
export interface StackLanes {
  events: EventModel;
  model: ScoreModel;
  width: number;
  narrow: boolean;
  stale: boolean;
  selected: { index: number; identity: string } | null;
  setSelected(selected: null): void;
  hover: number | null;
  setHover(index: number | null): void;
  setDragged(dragged: { index: number; value: number } | null): void;
  drag: React.RefObject<EventValueDrag | null>;
  canvases: React.RefObject<Map<string, HTMLCanvasElement>>;
  editing: Editing | null;
  setEditing(editing: Editing | null): void;
  typing: React.RefObject<Editing | null>;
  x(seconds: number): number;
  shownValue(index: number): number | null;
  codeValue(index: number): number | null;
  place(stack: EventStack, element: HTMLElement, clientX: number, clientY: number): EventPlacement | null;
  hint(index: number, clientX: number, clientY: number, value?: number): void;
  hideHint(): void;
  pick(index: number): void;
  startEditing(
    stack: EventStack,
    strip: EventStrip | null,
    index: number | null,
    clientX: number,
    clientY: number,
    element: Element,
    seconds?: number,
    value?: number,
  ): void;
  finishEditing(keep: boolean): void;
  commitValue(index: number, value: number, where: { x: number; y: number }): void;
  onKey(event: React.KeyboardEvent<HTMLDivElement>): void;
}

/**
 * One stack of event lanes: the song's (sticky, under the ruler) or a track's
 * under its open lane.
 *
 * The stack shows the chips, the canvas strips and the inline value field.
 */
export function EventStackView({
  stack,
  style,
  sticky,
  lanes,
}: {
  stack: EventStack;
  style: CSSProperties;
  sticky: boolean;
  lanes: StackLanes;
}) {
  const {
    events,
    model,
    width,
    narrow,
    stale,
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
  } = lanes;
  const key = stackKey(stack);
  const strips = stack.height - stack.stripsTop - STACK_PAD;
  const editingHere = editing && editing.stack === key ? editing : null;
  return (
    <div
      key={key}
      className={sticky ? styles.global : styles.stack}
      style={
        {
          ...style,
          "--track": stack.track === null ? "var(--accent-rgb)" : trackChannels(stack.track),
        } as CSSProperties
      }
      data-score-events={key}
      tabIndex={-1}
      onKeyDown={onKey}
      data-stale={stale || undefined}
    >
      <div className={styles.labels} aria-hidden="true">
        {stack.chips.length > 0 && (
          <span
            className={styles.label}
            style={{ height: CHIPS_HEIGHT }}
            title={stack.track === null ? SONG_TITLE : setupTitle(stack.track)}
          >
            {stack.track === null ? "Song" : "Setup"}
          </span>
        )}
        {stack.strips.map(strip => (
          <span
            key={strip.kind}
            className={styles.label}
            style={{ height: strip.height }}
            data-event-strip={strip.kind}
            data-low={strip.low}
            data-high={strip.high}
            title={stripTitle(strip.meta.label, strip.events.length)}
          >
            {narrow ? strip.meta.short : strip.meta.label}
          </span>
        ))}
      </div>
      <div className={styles.timeline} data-score-timeline>
        {stack.chips.length > 0 && (
          <Chips
            stack={stack}
            events={events!}
            model={model}
            x={x}
            width={width}
            selected={selected?.index ?? null}
            shownValue={shownValue}
            onPick={(index, element) => {
              element.closest<HTMLElement>("[data-score-events]")?.focus({ preventScroll: true });
              pick(index);
            }}
            onEdit={(index, clientX, clientY, element) => startEditing(stack, null, index, clientX, clientY, element)}
            onHint={hint}
            onLeave={hideHint}
          />
        )}
        {strips > 0 && (
          <canvas
            className={styles.canvas}
            style={{ top: stack.stripsTop, height: strips }}
            ref={element => {
              if (element) {
                canvases.current.set(key, element);
              } else {
                canvases.current.delete(key);
              }
            }}
            onPointerDown={event => {
              if (event.button !== 0) {
                return;
              }

              event.stopPropagation();
              (event.currentTarget.closest("[data-score-events]") as HTMLElement | null)?.focus({
                preventScroll: true,
              });
              const found = place(stack, event.currentTarget, event.clientX, event.clientY);
              hideHint();
              if (!found || found.index === null) {
                setSelected(null);
                return;
              }
              pick(found.index);
              const chosen = events!.events[found.index]!;
              if (found.strip.meta.shape === "step" && chosen.editable) {
                try {
                  event.currentTarget.setPointerCapture(event.pointerId);
                } catch {
                  /* unknown pointer id: drag without capture */
                }
                const from = codeValue(found.index) ?? valueOf(chosen);
                drag.current = {
                  index: found.index,
                  strip: found.strip,
                  y: event.clientY,
                  from,
                  moved: false,
                  value: from,
                };
              }
            }}
            onPointerMove={event => {
              const state = drag.current;
              if (state) {
                if (!state.moved && Math.abs(event.clientY - state.y) < 3) {
                  return;
                }

                state.moved = true;
                const kind = events!.kinds[events!.events[state.index]!.kind];

                // Dragging DRAG_PX pixels sweeps across the strip's full range,
                // whatever the strip's height. Shift drags at quarter speed.
                const span = (Math.max(1, state.strip.high - state.strip.low) / DRAG_PX) * (event.shiftKey ? 0.25 : 1);
                const value = Math.round(
                  clamp(
                    state.from + (state.y - event.clientY) * span,
                    kind?.min ?? state.strip.low,
                    kind?.max ?? state.strip.high,
                  ),
                );
                state.value = value;
                setDragged({ index: state.index, value });
                hint(state.index, event.clientX, event.clientY, value);
                return;
              }
              const found = place(stack, event.currentTarget, event.clientX, event.clientY);
              const index = found?.index ?? null;
              if (index !== hover) {
                setHover(index);
              }
              if (index === null) {
                hideHint();
              } else {
                hint(index, event.clientX, event.clientY);
              }
            }}
            onPointerUp={event => {
              const state = drag.current;
              drag.current = null;
              if (!state) {
                return;
              }

              setDragged(null);
              hideHint();
              if (state.moved && state.value !== state.from) {
                commitValue(state.index, state.value, {
                  x: event.clientX,
                  y: event.clientY,
                });
              }
            }}
            onPointerCancel={() => {
              drag.current = null;
              setDragged(null);
            }}
            onLostPointerCapture={() => {
              if (drag.current) {
                drag.current = null;
                setDragged(null);
              }
            }}
            onPointerLeave={() => {
              if (!drag.current) {
                setHover(null);
                hideHint();
              }
            }}
            onDoubleClick={event => {
              event.stopPropagation();
              const found = place(stack, event.currentTarget, event.clientX, event.clientY);
              if (!found) {
                return;
              }

              const value = found.strip.meta.shape === "step" ? Math.round(yValue(found.strip, found.y)) : undefined;
              startEditing(
                stack,
                found.strip,
                found.index,
                event.clientX,
                event.clientY,
                event.currentTarget,
                found.seconds,
                value,
              );
            }}
          />
        )}
        {editingHere && (
          <input
            className={styles.input}
            autoFocus
            aria-label={valueLabel(editingHere.strip.replace(/_/g, " "))}
            style={{
              left: clamp(editingHere.x - 24, 0, Math.max(0, width - 64)),
              top: clamp(editingHere.y - 10, 0, Math.max(0, stack.height - 20)),
            }}
            value={editingHere.text}
            onChange={event => {
              const next = { ...editingHere, text: event.target.value };
              typing.current = next;
              setEditing(next);
            }}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.key !== "Enter" && event.key !== "Escape") {
                return;
              }

              event.preventDefault();
              finishEditing(event.key === "Enter");

              // Move focus to the lanes before the field unmounts. Unmounting a
              // focused field fires no blur, so the window would think text
              // still has focus and undo "typing" instead of the archive edit.
              event.currentTarget.closest<HTMLElement>("[data-score-events]")?.focus({ preventScroll: true });
            }}
            onBlur={() => finishEditing(true)}
            onPointerDown={event => event.stopPropagation()}
          />
        )}
      </div>
    </div>
  );
}
