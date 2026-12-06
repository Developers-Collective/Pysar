import type { PointerEvent as ReactPointerEvent } from "react";
import { useRef } from "react";
import { type ScoreModel } from "./scoreModel";
import type { ScoreViewProps } from "./scoreViewTypes";

interface RulerDrag {
  from: number;
  moved: boolean;
  x: number;
}

/**
 * Handle the pointer on the ruler. A click seeks there, or moves the
 * play-from cursor while stopped. A drag picks a time range and selects the
 * notes that overlap it.
 */
export function useScoreRuler(
  model: ScoreModel | null,
  timeAtX: (clientX: number) => number,
  setRange: (range: [number, number] | null) => void,
  seekOrSet: (at: number) => void,
  setCursor: (at: number) => void,
  props: ScoreViewProps,
) {
  // The press on the ruler. It turns into a drag once the pointer moves 4px
  // sideways.
  const rulerDrag = useRef<RulerDrag | null>(null);
  function onRulerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !model) {
      return;
    }

    event.currentTarget.setPointerCapture(event.pointerId);
    rulerDrag.current = { from: timeAtX(event.clientX), moved: false, x: event.clientX };
  }
  function onRulerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const state = rulerDrag.current;
    if (!state || (!state.moved && Math.abs(event.clientX - state.x) < 4)) {
      return;
    }

    state.moved = true;
    const at = timeAtX(event.clientX);
    setRange([Math.min(state.from, at), Math.max(state.from, at)]);
  }
  function onRulerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const state = rulerDrag.current;
    rulerDrag.current = null;
    if (!state || !model) {
      return;
    }

    if (!state.moved) {
      setRange(null);
      seekOrSet(state.from);
      return;
    }
    const at = timeAtX(event.clientX);
    const stretch: [number, number] = [Math.min(state.from, at), Math.max(state.from, at)];
    setRange(stretch);
    setCursor(stretch[0]);
    const picked = model.score.notes.flatMap((note, index) =>
      note.at < stretch[1] && note.end > stretch[0] ? [index] : [],
    );
    props.onSelect(picked, "replace");
    const first = picked[0];
    if (first !== undefined) {
      props.onReveal(model.score.notes[first]!.line);
    }
  }

  return { onRulerDown, onRulerMove, onRulerUp, rulerDrag };
}
