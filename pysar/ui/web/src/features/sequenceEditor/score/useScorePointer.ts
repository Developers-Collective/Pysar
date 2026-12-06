import type { PointerEvent as ReactPointerEvent } from "react";
import { useRef } from "react";
import { clamp } from "../../../core/common";
import { type Live, noteGeometry, type Row } from "./drawingModel";
import type { GestureContext } from "./editing/gestureTypes";
import type { NoteGestures } from "./editing/noteGestures";
import type { NoteOverlay } from "./editing/noteOverlay";
import { showScoreHover } from "./scoreHover";
import { type ScoreModel, visibleNotes } from "./scoreModel";
import { NOTE_HIT, reducedMotion, type ScoreViewProps } from "./scoreViewTypes";
import { useScoreRuler } from "./useScoreRuler";

/**
 * What useScorePointer reads from the score view: the score, its layout and
 * zoom, and the setters that pointer gestures call.
 */
export interface ScorePointerOptions {
  props: ScoreViewProps;
  model: ScoreModel | null;
  rows: Row[];

  /** The zoom in pixels per second. */
  zoom: number;

  /** The time at the left edge of the lanes, in seconds. */
  left: number;

  /** The length in seconds that the score draws. */
  scale: number;
  width: number;

  /** The height of all lanes together, in px. */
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

interface ScorePointerDrag {
  x: number;
  y: number;
  hit: number | null;
  moved: boolean;
  shift: boolean;
  id: number;
}

/**
 * Pointer handling for the score: hover hints plus presses and drags in the
 * lanes and on the ruler.
 */
export function useScorePointer(options: ScorePointerOptions) {
  const {
    props,
    model,
    rows,
    zoom,
    left,
    scale,
    width,
    total,
    size,
    step,
    audition,
    root,
    body,
    rulerCanvas,
    marquee,
    tooltip,
    live,
    gestures,
    setDragOverlay,
    setRange,
    setCursor,
    seekOrSet,
    requestDraw,
  } = options;

  // Without notes there's no lanes body. The ruler has the same horizontal
  // geometry.
  const timeAtX = (clientX: number) => {
    const box = (body.current ?? rulerCanvas.current)?.getBoundingClientRect();
    return box ? clamp(left + (clientX - box.left) / zoom, 0, scale) : left;
  };
  function rowAtY(clientY: number): { row: Row; y: number } | null {
    const box = body.current?.getBoundingClientRect();
    if (!box) {
      return null;
    }

    const y = clientY - box.top;
    const row = rows.find(each => y >= each.top && y < each.top + each.height);
    return row ? { row, y: y - row.top } : null;
  }
  function hitNote(clientX: number, clientY: number): number | null {
    if (!model) {
      return null;
    }

    const found = rowAtY(clientY);
    if (!found) {
      return null;
    }

    const { row, y } = found;
    const at = timeAtX(clientX);
    const slack = NOTE_HIT / zoom;
    let best: number | null = null;
    let distance = Infinity;
    for (const index of visibleNotes(model, row.track, at - slack, at + slack)) {
      const note = model.score.notes[index]!;
      const geometry = noteGeometry(row, note.key);
      const dy = y < geometry.y ? geometry.y - y : y > geometry.y + geometry.h ? y - geometry.y - geometry.h : 0;
      const dx = at < note.at ? (note.at - at) * zoom : at > note.end ? (at - note.end) * zoom : 0;
      const d = dx + dy * 1.5;
      if (dy <= (row.expanded ? 1.5 : 5) && dx <= NOTE_HIT && d < distance) {
        distance = d;
        best = index;
      }
    }
    return best;
  }

  // Lane geometry for note gestures.
  function gestureContext(): GestureContext | null {
    if (!props.editing || !model) {
      return null;
    }

    return {
      model,
      editing: props.editing,
      rows,
      zoom,
      step,
      selected: props.selected,
      rowAt: rowAtY,
      timeAt: timeAtX,
      hit: hitNote,
      select: props.onSelect,
      audition: props.onAudition,
      auditioning: audition,
      preview: setDragOverlay,
      hint: showHint,
      reveal: index => {
        const note = model.score.notes[index];
        if (note && !note.ghost) {
          props.onReveal(note.line);
        }
      },
      reducedMotion: reducedMotion(),
    };
  }

  /**
   * Show a hint at the pointer, like what a drag will do or why the drag
   * can't happen. A null text or a missing position hides the hint.
   */
  function showHint(text: string | null, clientX?: number, clientY?: number) {
    const element = tooltip.current;
    if (!element) {
      return;
    }

    if (!text || clientX === undefined || clientY === undefined) {
      element.hidden = true;
      return;
    }
    element.textContent = text;
    const box = root.current!.getBoundingClientRect();
    element.hidden = false;
    element.style.transform = `translate(${clamp(
      clientX - box.left + 14,
      0,
      Math.max(0, size.width - element.offsetWidth - 4),
    )}px, ${clientY - box.top + 16}px)`;
  }

  // Lane selection: click a note (Shift toggles), drag a marquee box, or click
  // empty space to move the play cursor.
  const drag = useRef<ScorePointerDrag | null>(null);
  function onBodyDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !model) {
      return;
    }

    root.current?.focus({ preventScroll: true });

    // Note gestures in open lanes take precedence over picking.
    const editing = gestureContext();
    if (editing && gestures.current.down(event, editing)) {
      hideTooltip();
      setRange(null);
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      hit: hitNote(event.clientX, event.clientY),
      moved: false,
      shift: event.shiftKey,
      id: event.pointerId,
    };
    hideTooltip();
  }
  function onBodyMove(event: ReactPointerEvent<HTMLDivElement>) {
    const editing = gestureContext();
    if (editing && gestures.current.active) {
      gestures.current.move(event, editing);
      return;
    }
    const state = drag.current;
    if (!state) {
      const edge = gestures.current.edge;
      if (editing) {
        gestures.current.hover(event, editing);
      }
      if (edge !== gestures.current.edge) {
        requestDraw();
      }
      hover(event);
      return;
    }
    if (!state.moved && Math.hypot(event.clientX - state.x, event.clientY - state.y) < 4) {
      return;
    }

    state.moved = true;
    const box = body.current?.getBoundingClientRect();
    const element = marquee.current;
    if (!box || !element) {
      return;
    }

    const x0 = Math.min(state.x, event.clientX) - box.left;
    const x1 = Math.max(state.x, event.clientX) - box.left;
    const y0 = Math.min(state.y, event.clientY) - box.top;
    const y1 = Math.max(state.y, event.clientY) - box.top;
    element.hidden = false;
    Object.assign(element.style, {
      left: `${clamp(x0, 0, width)}px`,
      top: `${clamp(y0, 0, total)}px`,
      width: `${clamp(x1, 0, width) - clamp(x0, 0, width)}px`,
      height: `${clamp(y1, 0, total) - clamp(y0, 0, total)}px`,
    });
  }

  // Also called on lostpointercapture. No pointerup follows then.
  function cancelBodyDrag() {
    drag.current = null;
    if (marquee.current) {
      marquee.current.hidden = true;
    }
    const editing = gestureContext();
    if (editing) {
      gestures.current.cancel(editing);
    }
  }
  function onBodyUp(event: ReactPointerEvent<HTMLDivElement>) {
    const editing = gestureContext();
    if (editing && gestures.current.active) {
      gestures.current.up(editing);
      return;
    }
    const state = drag.current;
    drag.current = null;
    if (!state || !model) {
      return;
    }

    if (marquee.current) {
      marquee.current.hidden = true;
    }
    if (!state.moved) {
      if (state.hit !== null) {
        const note = model.score.notes[state.hit]!;
        props.onSelect([state.hit], state.shift ? "toggle" : "replace");
        setRange(null);
        props.onReveal(note.line);
        if (audition) {
          props.onAudition(note.track, note.key, note.velocity, note.end - note.at);
        }
      } else {
        if (!state.shift) {
          props.onSelect([], "replace");
          setRange(null);
        }
        seekOrSet(timeAtX(event.clientX));
      }
      return;
    }

    // Notes inside the box. In open lanes the box also limits the key range.
    const box = body.current?.getBoundingClientRect();
    if (!box) {
      return;
    }

    const t0 = timeAtX(Math.min(state.x, event.clientX));
    const t1 = timeAtX(Math.max(state.x, event.clientX));
    const y0 = Math.min(state.y, event.clientY) - box.top;
    const y1 = Math.max(state.y, event.clientY) - box.top;
    const picked: number[] = [];
    for (const row of rows) {
      if (row.top + row.height < y0 || row.top > y1) {
        continue;
      }

      for (const index of visibleNotes(model, row.track, t0, t1)) {
        const note = model.score.notes[index]!;
        const geometry = noteGeometry(row, note.key);
        const top = row.top + geometry.y;
        const bottom = top + geometry.h;
        if (bottom >= y0 && top <= y1) {
          picked.push(index);
        }
      }
    }
    props.onSelect(picked, state.shift ? "add" : "replace");
    setRange(null);
    const first = picked.map(index => model.score.notes[index]!).sort((a, b) => a.at - b.at || a.line - b.line)[0];
    if (first) {
      props.onReveal(first.line);
    }
  }

  /**
   * Show the hover hint for the note under the pointer. The notes that start
   * with it in its lane share the hint and the highlight. That's a chord, or
   * a pixel's worth of notes when zoomed out.
   */
  function hover(event: ReactPointerEvent<HTMLDivElement>) {
    return showScoreHover(
      {
        model,
        hitNote,
        tooltip,
        hideTooltip,
        zoom,
        live,
        requestDraw,
        props,
        rowAtY,
        root,
        size,
      },
      event,
    );
  }
  function hideTooltip() {
    if (tooltip.current) {
      tooltip.current.hidden = true;
    }
    if (live.current.hover !== null) {
      live.current.hover = null;
      requestDraw();
    }
  }
  const { onRulerDown, onRulerMove, onRulerUp, rulerDrag } = useScoreRuler(
    model,
    timeAtX,
    setRange,
    seekOrSet,
    setCursor,
    props,
  );
  return {
    timeAtX,
    hitNote,
    gestureContext,
    hideTooltip,
    onBodyDown,
    onBodyMove,
    onBodyUp,
    cancelBodyDrag,
    onBodyLeave: () => {
      if (!drag.current && !gestures.current.active) {
        hideTooltip();
      }
    },
    onRulerDown,
    onRulerMove,
    onRulerUp,
    releaseRuler: () => {
      rulerDrag.current = null;
    },
  };
}
