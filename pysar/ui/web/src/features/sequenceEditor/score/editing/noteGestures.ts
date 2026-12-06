import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { clamp, isMac } from "../../../../core/common";
import { plural } from "../../../../core/wording/words";
import { keysHeight } from "../drawingModel";
import { barOf } from "../scoreLinesModel";
import { keyName } from "../scoreModel";
import { barAt, DRAG_PX, keyAt, nearEnd, semitonesOf, TIME_PX } from "./gestureModel";
import type { Gesture, GestureContext, Kind } from "./gestureTypes";
import { inBeats, shared, sharedInsert } from "./gestureWords";
import type { Edit } from "./noteEditingTypes";
import { noteGestureKey } from "./noteKeyboard";
import { snapTick } from "./noteOverlay";
import { hoverNoteGesture } from "./notePointer";
import { noteDragPosition } from "./scoreEditWords";

/** The note gestures in open lanes: move, length, velocity and draw. */
export class NoteGestures {
  private gesture: Gesture | null = null;

  /** The note whose end handle is under the pointer. */
  edge: number | null = null;

  get active() {
    return this.gesture !== null;
  }

  /**
   * Start a gesture on a press in an open lane. Returns false when the press
   * isn't a note gesture. The score then treats the press as picking.
   */
  down(event: ReactPointerEvent<HTMLElement>, context: GestureContext): boolean {
    const { editing, model } = context;
    if (event.button !== 0 || editing.off) {
      return false;
    }

    const found = context.rowAt(event.clientY);
    if (!found || !found.row.expanded) {
      return false;
    }

    const { row, y } = found;
    const strip = Boolean(row.strip) && y >= keysHeight(row);
    const index = strip ? barAt(context, row, event.clientX) : context.hit(event.clientX, event.clientY);
    const command = isMac() ? event.metaKey : event.ctrlKey;
    if (index === null) {
      if (!command || strip) {
        return false;
      }

      // Draw a new one-step note at the grid step and key under the pointer.
      const tick = snapTick(model.tickAt(context.timeAt(event.clientX)), context.step, "floor");
      this.start(event, context, {
        kind: "draw",
        index: null,
        row,
        targets: [],
        tick,
        key: keyAt(row, y),
        length: Math.max(context.step, 1) === 1 ? Math.max(1, model.score.timebase / 4) : context.step,
        velocity: editing.velocityFor(row.track.track),
        strip: false,
        picked: false,
      });
      this.drawPreview(context);
      return true;
    }
    const note = model.score.notes[index]!;
    let targets: number[];
    let picked = false;
    if (!context.selected.has(index)) {
      picked = true;
      targets = event.shiftKey ? [...context.selected, index] : [index];
      context.select([index], event.shiftKey ? "add" : "replace");
      context.reveal(index);
    } else {
      targets = [...context.selected];
    }
    const info = editing.info(index);
    const kind: Kind =
      strip || event.altKey ? "velocity" : nearEnd(context, row, index, event.clientX) ? "length" : "move";
    this.start(event, context, {
      kind,
      index,
      row,
      targets,
      tick: note.tick,
      key: note.key,
      length: info?.length ?? 0,
      velocity: info?.velocity ?? note.velocity,
      strip,
      picked,
    });

    // The audition lasts while the button is down.
    if (kind === "move" && context.auditioning && !picked) {
      context.audition(note.track, note.key, note.velocity, note.end - note.at);
    }
    return true;
  }

  private start(
    event: ReactPointerEvent<HTMLElement>,
    context: GestureContext,
    part: Pick<
      Gesture,
      "kind" | "index" | "row" | "targets" | "tick" | "key" | "length" | "velocity" | "strip" | "picked"
    >,
  ) {
    event.currentTarget.setPointerCapture(event.pointerId);
    const lengths = new Map<number, number>();
    const velocities = new Map<number, number>();
    for (const target of part.targets) {
      const info = context.editing.info(target);
      const note = context.model.score.notes[target];
      if (info?.length !== null && info?.length !== undefined) {
        lengths.set(target, info.length);
      }
      velocities.set(target, info?.velocity ?? note?.velocity ?? 100);
    }
    const rowY = context.rowAt(event.clientY)?.y ?? 0;
    this.gesture = {
      ...part,
      x: event.clientX,
      y: event.clientY,
      rowY,
      moved: false,
      shift: event.shiftKey,
      edit: null,
      done: null,
      reason: null,
      lengths,
      velocities,
      semitones: 0,
      delta: 0,
    };
    context.hint(null);
  }

  move(event: ReactPointerEvent<HTMLElement>, context: GestureContext): boolean {
    const gesture = this.gesture;
    if (!gesture) {
      this.hover(event, context);
      return false;
    }
    if (
      !gesture.moved &&
      Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < DRAG_PX &&
      gesture.kind !== "draw"
    ) {
      return true;
    }

    gesture.moved = true;
    const { model, editing } = context;
    const snap = event.altKey && gesture.kind !== "velocity" ? 1 : context.step;
    let edit: Edit | null = null;
    let label = "";
    if (gesture.kind === "move") {
      const semitones = semitonesOf(gesture, context, event.clientY);
      let delta = 0;
      if (Math.abs(event.clientX - gesture.x) >= TIME_PX) {
        const moved = model.tickAt(context.timeAt(event.clientX)) - model.tickAt(context.timeAt(gesture.x));
        delta = snapTick(gesture.tick + moved, snap) - gesture.tick;
      }
      if (delta && gesture.index !== null) {
        const can = editing.can(gesture.index).time;
        if (can !== true) {
          gesture.reason = can;
          delta = 0;
        }
      }
      if (semitones !== gesture.semitones && context.auditioning) {
        const note = model.score.notes[gesture.index!]!;
        context.audition(
          note.track,
          clamp(gesture.key + semitones, 0, 127),
          note.velocity,
          Math.min(0.35, note.end - note.at),
        );
      }
      gesture.semitones = semitones;
      gesture.delta = delta;
      edit = delta
        ? { kind: "move", notes: gesture.targets, delta, semitones }
        : semitones
          ? {
              kind: "transpose",
              notes: gesture.targets,
              semitones,
            }
          : null;
      label =
        `${keyName(clamp(gesture.key + semitones, 0, 127))}${
          semitones ? ` (${semitones > 0 ? "+" : ""}${semitones})` : ""
        } in bar ${barOf(model, model.timeAt(gesture.tick + delta))}` +
        (delta ? ` (${delta > 0 ? "+" : ""}${delta} ticks)` : "");
    } else if (gesture.kind === "length") {
      const end = snapTick(model.tickAt(context.timeAt(event.clientX)), snap);
      const length = Math.max(snap, end - gesture.tick, 1);
      const change = length - gesture.length;
      const values = new Map<number, number>();
      for (const [target, was] of gesture.lengths) {
        values.set(target, Math.max(1, was + change));
      }
      edit = change ? { kind: "length", values } : null;
      label = `length ${length} ticks${inBeats(length, model)}`;
    } else if (gesture.kind === "velocity") {
      let velocity: number;
      if (gesture.strip) {
        // Lanes can re-layout during the drag. Look up the track's current row.
        const row = context.rows.find(each => each.track.track === gesture.row.track.track) ?? gesture.row;
        const box = context.rowAt(event.clientY);
        const y = box && box.row.track.track === row.track.track ? box.y : gesture.rowY + (event.clientY - gesture.y);
        velocity = Math.round((1 - (y - keysHeight(row) - 3) / Math.max(1, row.strip! - 6)) * 127);
      } else {
        velocity = gesture.velocity + Math.round((gesture.y - event.clientY) / 1.5);
      }
      velocity = clamp(velocity, 1, 127);
      const factor = velocity / Math.max(1, gesture.velocity);
      const values = new Map<number, number>();
      for (const [target, was] of gesture.velocities) {
        values.set(target, target === gesture.index ? velocity : clamp(Math.round(was * factor), 1, 127));
      }
      edit = velocity !== gesture.velocity || gesture.targets.length > 1 ? { kind: "velocity", values } : null;
      label = `velocity ${velocity}${
        gesture.targets.length > 1 ? ` (${plural(gesture.targets.length, "note")} scaled)` : ""
      }`;
    } else {
      const end = snapTick(model.tickAt(context.timeAt(event.clientX)), snap);
      gesture.length = Math.max(snap > 1 ? snap : 1, end - gesture.tick);
      const found = context.rowAt(event.clientY);
      if (found && found.row.track.track === gesture.row.track.track && found.y < keysHeight(found.row)) {
        gesture.key = keyAt(found.row, found.y);
      }
      this.drawPreview(context, event.clientX, event.clientY);
      return true;
    }
    this.update(gesture, context, edit, label, event.clientX, event.clientY);
    return true;
  }

  /**
   * Show edit as the preview if the plan accepts it. Otherwise the preview
   * keeps the last edit that worked, and the hint says why edit can't be made.
   */
  private update(
    gesture: Gesture,
    context: GestureContext,
    edit: Edit | null,
    label: string,
    clientX: number,
    clientY: number,
  ) {
    const { editing } = context;
    gesture.edit = edit;
    let reason = gesture.kind === "move" && gesture.delta === 0 ? gesture.reason : null;
    if (!edit) {
      gesture.done = null;
      context.preview(null);
    } else {
      const planned = editing.plan(edit);
      if (planned.ok) {
        gesture.done = edit;
        context.preview(editing.preview(planned));
      } else {
        reason = planned.reason;
      }
    }
    const sharedHint = shared(gesture, context);
    context.hint([label, reason, sharedHint].filter(Boolean).join("\n"), clientX, clientY);
  }

  private drawPreview(context: GestureContext, clientX?: number, clientY?: number) {
    const gesture = this.gesture!;
    const edit: Edit = {
      kind: "insert",
      notes: [
        {
          track: gesture.row.track.track,
          tick: gesture.tick,
          key: gesture.key,
          velocity: gesture.velocity,
          length: gesture.length,
        },
      ],
    };
    gesture.edit = edit;
    const planned = context.editing.plan(edit);
    const model = context.model;
    const at = model.timeAt(gesture.tick);
    const end = model.timeAt(gesture.tick + gesture.length);
    if (planned.ok) {
      gesture.done = edit;
      context.preview(context.editing.preview(planned));
    } else {
      gesture.done = null;
      context.preview({
        notes: new Map(),
        hidden: new Set(),
        added: [
          {
            track: gesture.row.track.track,
            tick: gesture.tick,
            at,
            end,
            key: gesture.key,
            velocity: gesture.velocity,
            line: 1,
          },
        ],
        at: 0,
        refused: true,
      });
    }
    const where = noteDragPosition(keyName(gesture.key), barOf(model, at), gesture.length);
    if (clientX !== undefined) {
      context.hint(
        [where, planned.ok ? sharedInsert(planned) : planned.reason].filter(Boolean).join("\n"),
        clientX,
        clientY,
      );
    }
  }

  up(context: GestureContext): boolean {
    const gesture = this.gesture;
    if (!gesture) {
      return false;
    }

    this.gesture = null;
    context.hint(null);
    const { editing } = context;
    if (!gesture.moved && gesture.kind !== "draw") {
      context.preview(null);
      if (gesture.index === null) {
        return true;
      }

      // Plain click: pick this note unless the press already did.
      if (!gesture.picked) {
        context.select([gesture.index], gesture.shift ? "toggle" : "replace");
      }
      context.reveal(gesture.index);
      const note = context.model.score.notes[gesture.index]!;
      if (context.auditioning && gesture.picked) {
        context.audition(note.track, note.key, note.velocity, note.end - note.at);
      }
      return true;
    }
    const edit = gesture.done;
    if (!edit) {
      context.preview(null);
      if (gesture.edit) {
        context.hint(null);
      }
      return true;
    }
    const settle = context.reducedMotion ? undefined : new Set(gesture.targets);
    const failed = editing.apply(edit, settle);
    context.preview(null);
    if (!failed && gesture.kind === "draw" && context.auditioning) {
      context.audition(gesture.row.track.track, gesture.key, gesture.velocity, 0.3);
    }
    return true;
  }

  cancel(context: GestureContext) {
    if (!this.gesture) {
      return false;
    }

    this.gesture = null;
    context.preview(null);
    context.hint(null);
    return true;
  }

  /** Draw a one-step note on a double-click on empty space in an open lane. */
  doubleClick(event: ReactMouseEvent<HTMLElement>, context: GestureContext): boolean {
    const { editing, model } = context;
    if (editing.off) {
      return false;
    }

    const found = context.rowAt(event.clientY);
    if (
      !found ||
      !found.row.expanded ||
      found.y >= keysHeight(found.row) ||
      context.hit(event.clientX, event.clientY) !== null
    ) {
      return false;
    }

    const { row, y } = found;
    const tick = snapTick(model.tickAt(context.timeAt(event.clientX)), context.step, "floor");
    const length = context.step > 1 ? context.step : Math.max(1, model.score.timebase / 4);
    const key = keyAt(row, y);
    const velocity = editing.velocityFor(row.track.track);
    const failed = editing.apply({ kind: "insert", notes: [{ track: row.track.track, tick, key, velocity, length }] });
    if (failed) {
      context.hint(failed, event.clientX, event.clientY);
    } else if (context.auditioning) {
      context.audition(row.track.track, key, velocity, 0.3);
    }
    return true;
  }

  /** Handle the note editing keys. Returns whether the key did something. */
  key(event: ReactKeyboardEvent<HTMLElement>, context: GestureContext): boolean {
    return noteGestureKey(this, event, context);
  }

  /** Set the cursor and the end-handle highlight to show what a press does. */
  hover(event: ReactPointerEvent<HTMLElement>, context: GestureContext) {
    return hoverNoteGesture(this, event, context);
  }
}
