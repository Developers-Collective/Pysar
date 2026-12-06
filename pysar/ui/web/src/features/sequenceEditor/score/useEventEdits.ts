import type { EditorView } from "@codemirror/view";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { clamp } from "../../../core/common";
import type { SourceChange } from "./editing/scoreEditTypes";
import { eventAnchorAt } from "./eventAnchorModel";
import { commandText, deleteLine, insertBefore, type LineEdit, setValue } from "./eventEdits";
import type { Editing, EventEditsOptions, Pending } from "./eventEditTypes";
import { formatInput, parseInput, stackKey } from "./eventInputModel";
import type { Ghost } from "./eventLanesDrawing";
import { type EventStack, type EventStrip, valueAt, valueOf } from "./eventLanesModel";
import {
  CHANGES_APPLYING,
  eventsRemoved,
  externalValue,
  invalidEventValue,
  OPEN_CODE_TO_EDIT,
  repeatedTrackCode,
  SOURCE_LINE_MISSING,
  unknownValueRange,
} from "./scoreWords";

const NOTICE_MS = 4200;

interface EventNotice {
  text: string;
  x: number;
  y: number;
}

/**
 * Edit event-lane values by dispatching MML transactions to CodeMirror.
 *
 * Values can be typed, stepped with Up/Down, deleted or inserted. Pending and
 * ghost maps preview edits immediately until the recompiled score arrives.
 */
export function useEventEdits({
  props,
  events,
  model,
  zoom,
  width,
  x,
  dragged,
  selected,
  setSelected,
}: EventEditsOptions) {
  const [editing, setEditing] = useState<Editing | null>(null);

  // The edit being typed, in a ref as well as in state. finishEditing clears
  // the ref at once, so the blur after Enter doesn't commit twice.
  const typing = useRef<Editing | null>(null);
  const [pending, setPending] = useState<Pending>(() => new Map());
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [notice, setNotice] = useState<EventNotice | null>(null);
  const noticeTimer = useRef(0);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  /**
   * The value that an event has in the code now. A pending edit's value comes
   * first, and a pending delete gives null. Otherwise the value comes from the
   * score. shownValue returns the dragged value during a drag.
   */
  const codeValue = (index: number): number | null => {
    const event = events!.events[index]!;
    return pending.has(event.line) ? pending.get(event.line)! : valueOf(event);
  };
  const shownValue = (index: number): number | null => (dragged?.index === index ? dragged.value : codeValue(index));

  function say(text: string, clientX: number, clientY: number) {
    window.clearTimeout(noticeTimer.current);
    setNotice({ text, x: clientX, y: clientY });
    noticeTimer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  }

  function dispatch(
    edit: (view: EditorView) =>
      | {
          changes: SourceChange | SourceChange[];
        }
      | { error: string },
    where: { x: number; y: number },
  ): boolean {
    const view = props.editor?.();
    if (!view) {
      say(OPEN_CODE_TO_EDIT, where.x, where.y);
      return false;
    }
    if (view.state.readOnly) {
      say(CHANGES_APPLYING, where.x, where.y);
      return false;
    }
    const made = edit(view);
    if ("error" in made) {
      say(made.error, where.x, where.y);
      return false;
    }
    const before = view.state.doc;
    view.dispatch({ changes: made.changes, userEvent: "input.event" });

    // A transaction filter may refuse the change. One does for code outside
    // the shown sequence.
    return view.state.doc !== before;
  }
  function lineOf(view: EditorView, scoreLine: number) {
    const number = props.toLine(scoreLine);
    return number >= 1 && number <= view.state.doc.lines ? view.state.doc.line(number) : null;
  }
  const at = (line: { from: number }, edit: LineEdit) => ({
    changes: {
      from: line.from + edit.from,
      to: line.from + edit.to,
      insert: edit.insert,
    },
  });

  function commitValue(index: number, value: number, where: { x: number; y: number }) {
    const event = events!.events[index]!;
    const kind = events!.kinds[event.kind];
    if (!kind) {
      say(unknownValueRange(event.kind), where.x, where.y);
      return;
    }
    if (value === codeValue(index)) {
      return;
    }

    const done = dispatch(view => {
      const line = lineOf(view, event.line);
      if (!line) {
        return { error: SOURCE_LINE_MISSING };
      }

      const result = setValue(line.text, event.text, kind.command, value, kind);
      return "error" in result ? result : at(line, result.edit);
    }, where);
    if (done) {
      setPending(old => new Map(old).set(event.line, value));
      props.onReveal(event.line);
    }
  }
  function commitDelete(index: number, where: { x: number; y: number }) {
    const event = events!.events[index]!;
    const done = dispatch(view => {
      const doc = view.state.doc;
      const number = props.toLine(event.line);
      const result = deleteLine(
        n => (n >= 1 && n <= doc.lines ? doc.line(n).text : undefined),
        doc.lines,
        number,
        event.text,
      );
      if ("error" in result) {
        return result;
      }

      const line = doc.line(result.line);

      // Delete the line with the line break after it. The last line has
      // none, so it goes with the break before it.
      return line.number < doc.lines
        ? { changes: { from: line.from, to: line.to + 1, insert: "" } }
        : { changes: { from: Math.max(0, line.from - 1), to: line.to, insert: "" } };
    }, where);
    if (done) {
      setPending(old => new Map(old).set(event.line, null));
      setSelected(null);
      const runs = events!.lineEvents.get(event.line)?.length ?? 1;
      if (runs > 1) {
        say(eventsRemoved(runs), where.x, where.y);
      }
    }
  }

  /**
   * Find where a new event of strip goes when the user clicks at seconds.
   * eventAnchorAt has the details.
   *
   * The event goes before a line that runs only once in the pass. A line that
   * runs more often would repeat the event on every run. Such a line gives an
   * error.
   */
  function anchorAt(
    stack: EventStack,
    strip: EventStrip,
    seconds: number,
  ):
    | {
        anchor: number | null;
        at: number;
        tick: number;
        existing: number | null;
        track?: number;
      }
    | { error: string } {
    return eventAnchorAt({ model, zoom, events, props }, stack, strip, seconds);
  }
  function commitInsert(
    stack: EventStack,
    strip: EventStrip,
    anchor: number | null,
    seconds: number,
    value: number,
    where: { x: number; y: number },
    tick?: number,
    track?: number,
  ) {
    const kind = events!.kinds[strip.kind];
    if (!kind) {
      return;
    }

    // Without an anchor line, props.place puts the event at the grid tick. It
    // splits the wait at that tick.
    if (anchor === null) {
      if (tick === undefined || track === undefined || !props.place) {
        return;
      }

      const written = commandText(kind.command, value, kind);
      if ("error" in written) {
        say(written.error, where.x, where.y);
        return;
      }
      const placed = dispatch(() => {
        const planned = props.place!(track, tick, written.text);
        if (!planned.ok) {
          return { error: planned.reason };
        }

        const plays = planned.placed?.[0]?.plays ?? 1;
        if (plays > 1) {
          return {
            error: repeatedTrackCode(track, plays),
          };
        }

        return { changes: planned.changes };
      }, where);
      if (placed) {
        setGhosts(old => [...old, { track: stack.track, kind: strip.kind, at: seconds, value }]);
      }
      return;
    }
    const done = dispatch(view => {
      const line = lineOf(view, anchor);
      if (!line) {
        return { error: SOURCE_LINE_MISSING };
      }

      const result = insertBefore(line.text, kind.command, value, kind);
      return "error" in result ? result : at(line, result.edit);
    }, where);
    if (done) {
      setGhosts(old => [...old, { track: stack.track, kind: strip.kind, at: seconds, value }]);
      props.onReveal(anchor);
    }
  }

  /**
   * Open the value field for the event at index. With index null, open it for
   * a new event of strip at seconds instead.
   *
   * element is any element inside the stack. The field goes into that stack's
   * timeline. value is the new event's first value. Without value, the field
   * starts at the strip's value at that time.
   */
  function startEditing(
    stack: EventStack,
    strip: EventStrip | null,
    index: number | null,
    clientX: number,
    clientY: number,
    element: Element,
    seconds?: number,
    value?: number,
  ) {
    const timeline = element
      .closest<HTMLElement>("[data-score-events]")
      ?.querySelector<HTMLElement>("[data-score-timeline]");
    if (!timeline) {
      return;
    }

    const box = timeline.getBoundingClientRect();
    let made: Editing;
    if (index !== null) {
      const event = events!.events[index]!;
      if (!event.editable) {
        say(externalValue(event.text), clientX, clientY);
        return;
      }
      made = {
        index,
        stack: stackKey(stack),
        strip: event.kind,
        at: event.at,
        anchor: null,
        x: clientX - box.left,
        y: clientY - box.top,
        clientX,
        clientY,
        text: formatInput(event.kind, shownValue(index) ?? valueOf(event)),
      };
    } else {
      if (!strip || seconds === undefined) {
        return;
      }

      const found = anchorAt(stack, strip, seconds);
      if ("error" in found) {
        say(found.error, clientX, clientY);
        return;
      }
      if (found.existing !== null) {
        startEditing(stack, strip, found.existing, clientX, clientY, element);
        return;
      }
      const start = value ?? valueAt(events!, strip, found.at) ?? Math.round((strip.low + strip.high) / 2);
      made = {
        index: null,
        stack: stackKey(stack),
        strip: strip.kind,
        at: found.at,
        anchor: found.anchor,
        x: x(found.at),
        y: clientY - box.top,
        clientX,
        clientY,
        text: formatInput(strip.kind, start),
        ...(found.track !== undefined
          ? {
              tick: found.tick,
              track: found.track,
            }
          : {}),
      };
    }
    typing.current = made;
    setEditing(made);
  }
  function finishEditing(keep: boolean) {
    const state = typing.current;
    typing.current = null;
    setEditing(null);
    if (!state || !keep) {
      return;
    }

    const stack = state.stack === "player" ? events!.global : events!.stacks.get(Number(state.stack));
    const strip = stack?.strips.find(each => each.kind === state.strip);
    const value = parseInput(state.strip, state.text);
    const where = { x: state.clientX, y: state.clientY };
    if (value === null) {
      say(invalidEventValue(state.strip.replace(/_/g, " ")), where.x, where.y);
      return;
    }
    if (state.index !== null) {
      commitValue(state.index, value, where);
    } else if (stack && strip && (state.anchor !== null || state.tick !== undefined)) {
      commitInsert(stack, strip, state.anchor, state.at, value, where, state.tick, state.track);
    }
  }

  function onKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement || !selected) {
      return;
    }

    const index = selected.index;
    const chosen = events!.events[index];
    if (!chosen) {
      return;
    }

    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const where = { x: box.left + clamp(x(chosen.at), 0, width), y: box.top + 8 };
    if (event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault();
      event.stopPropagation();
      commitDelete(index, where);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setSelected(null);
    } else if (
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!chosen.editable) {
        say(externalValue(chosen.text), where.x, where.y);
        return;
      }
      const kind = events!.kinds[chosen.kind];
      const now = codeValue(index) ?? valueOf(chosen);
      if (kind) {
        commitValue(
          index,
          clamp(now + (event.key === "ArrowUp" ? 1 : -1) * (event.shiftKey ? 10 : 1), kind.min, kind.max),
          where,
        );
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const stack =
        events!.global?.chips.some(chip => chip.events.includes(index)) ||
        events!.global?.strips.some(strip => strip.events.includes(index))
          ? events!.global
          : events!.stacks.get(chosen.track);
      if (stack) {
        startEditing(stack, null, index, where.x, where.y + 6, event.currentTarget);
      }
    }
  }
  return {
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
    say,
    commitValue,
    startEditing,
    finishEditing,
    onKey,
  };
}
