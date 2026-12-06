import { useLayoutEffect, useRef } from "react";
import styles from "./EventLanes.module.css";
import {
  CHIPS_HEIGHT,
  type EventChip,
  type EventModel,
  type EventStack,
  formatEventValue,
  programLabel,
  type ScoreEvent,
} from "./eventLanesModel";
import type { ScoreModel } from "./scoreModel";

/**
 * Chips for a track's one-off settings, each at its time.
 *
 * A chip that would overlap the previous one is pushed right. A chip scrolled
 * past sticks to the left edge.
 */
export function Chips({
  stack,
  events,
  model,
  x,
  width,
  selected,
  shownValue,
  onPick,
  onEdit,
  onHint,
  onLeave,
}: {
  stack: EventStack;
  events: EventModel;
  model: ScoreModel;
  x(seconds: number): number;
  width: number;
  selected: number | null;
  shownValue(index: number): number | null;
  onPick(index: number, element: HTMLElement): void;
  onEdit(index: number, clientX: number, clientY: number, element: HTMLElement): void;
  onHint(index: number, clientX: number, clientY: number): void;
  onLeave(): void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const placed = stack.chips.map(chip => {
    const index = chip.events[0]!;
    const event = events.events[index]!;
    const value = shownValue(index);
    return { chip, index, event, value, text: chipText(chip, event, value, model), at: Math.max(0, x(event.at)) };
  });

  // A chip's width is known only once the chip is in the page. Lay the chips
  // out after every render, before the browser paints.
  useLayoutEffect(() => {
    let end = 0;
    for (const element of row.current?.children ?? []) {
      const chip = element as HTMLElement;
      const at = Math.max(Number(chip.dataset.at), end);
      chip.style.transform = `translateX(${Math.round(at)}px)`;
      chip.hidden = at > width;
      end = at + chip.offsetWidth + 4;
    }
  });
  return (
    <div className={styles.chips} style={{ height: CHIPS_HEIGHT }} ref={row}>
      {placed.map(({ chip, index, event, value, text, at }) =>
        value === null ? null : (
          <button
            type="button"
            key={chip.kind}
            className={styles.chip}
            data-event-chip={chip.kind}
            data-selected={chip.events.includes(selected ?? -1) || undefined}
            data-locked={!event.editable || undefined}
            tabIndex={-1}
            data-at={at}
            onPointerDown={pointer => {
              pointer.stopPropagation();
              if (pointer.button === 0) {
                onPick(index, pointer.currentTarget);
              }
            }}
            onDoubleClick={pointer => {
              pointer.stopPropagation();
              onEdit(index, pointer.clientX, pointer.clientY, pointer.currentTarget);
            }}
            onPointerMove={pointer => onHint(index, pointer.clientX, pointer.clientY)}
            onPointerLeave={onLeave}
          >
            <span className={styles.chipName}>{chip.meta.short}</span>
            {text}
          </button>
        ),
      )}
    </div>
  );
}
function chipText(chip: EventChip, event: ScoreEvent, value: number | null, model: ScoreModel): string {
  if (value === null) {
    return "";
  }

  const shown = formatEventValue(chip.kind, value);
  if (chip.kind !== "program") {
    return shown;
  }

  const label = programLabel(model.score, event.track, value);
  return label ? `${shown}: ${label}` : shown;
}
