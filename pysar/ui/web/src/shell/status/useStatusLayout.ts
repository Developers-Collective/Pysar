import { type RefObject, useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { StatusHint } from "../../core/workspace/viewStatus";
import { fitStatus, type StatusFit } from "./statusModel";
import type { Slot } from "./useStatusSlots";

// Pixel gaps and the width of the overflow and shortcuts buttons from
// StatusBar.module.css. LEFT_GAP separates selection from counts. SIDES_GAP
// separates those from the state items and readouts.
const GAP = 2;
const LEFT_GAP = 10;
const SIDES_GAP = 16;
const MORE_WIDTH = 24;

// Reserve this many pixels for selection and editor notes before moving
// status items into the overflow menu.
const SELECTION_KEPT = 96;
const NOTE_KEPT = 120;

/** Measured status-bar content and its overflow menu state. */
export interface StatusLayout {
  bar: RefObject<HTMLElement | null>;
  more: RefObject<HTMLButtonElement | null>;
  counts: RefObject<HTMLSpanElement | null>;
  selection: RefObject<HTMLSpanElement | null>;
  note: RefObject<HTMLSpanElement | null>;
  hints: RefObject<HTMLButtonElement | null>;
  fit: StatusFit;
  menu: { x: number; y: number } | null;
  setMenu(menu: { x: number; y: number } | null): void;
  openMenu(): void;
  slotRef(id: string): (element: HTMLElement | null) => void;
}

/** Measure visible items and retain widths for items in the overflow menu. */
export function useStatusLayout(slots: readonly Slot[], viewHints: readonly StatusHint[]): StatusLayout {
  const bar = useRef<HTMLElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const counts = useRef<HTMLSpanElement>(null);
  const selection = useRef<HTMLSpanElement>(null);
  const note = useRef<HTMLSpanElement>(null);
  const hints = useRef<HTMLButtonElement>(null);
  const slotElements = useRef(new Map<string, HTMLElement>());

  // The last measured widths, kept for items that don't show now.
  const widths = useRef(new Map<string, number>());
  const [fit, setFit] = useState<StatusFit>({ hints: true, overflow: [] });
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [, resize] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    const element = bar.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(resize);
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  // Measure after each render so changed labels and window sizes both update
  // the overflow before the browser paints.
  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) {
      return;
    }

    for (const [id, slot] of slotElements.current) {
      if (!slot.isConnected || getComputedStyle(slot).display === "contents") {
        continue;
      }

      widths.current.set(id, slot.getBoundingClientRect().width);
    }

    if (hints.current) {
      widths.current.set("hints", hints.current.getBoundingClientRect().width);
    }

    const style = getComputedStyle(element);
    const inner = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);

    // Selection, counts and the editor note keep their room on the left.
    const pieces = [selection.current, counts.current, note.current].filter(piece => piece?.isConnected).length;
    const countsWidth = counts.current?.getBoundingClientRect().width ?? 0;
    const selectionWidth = Math.min(selection.current?.scrollWidth ?? 0, SELECTION_KEPT);
    const noteWidth = Math.min(note.current?.scrollWidth ?? 0, NOTE_KEPT);
    const kept = countsWidth + Math.max(0, pieces - 1) * LEFT_GAP + selectionWidth + noteWidth;

    const items = slots.map(slot => ({ ...slot, width: widths.current.get(slot.id) ?? guessWidth(slot.text) }));
    const hintsWidth = viewHints.length ? (widths.current.get("hints") ?? MORE_WIDTH) : 0;
    const next = fitStatus({
      available: inner - kept - SIDES_GAP,
      items,
      hints: hintsWidth,
      more: MORE_WIDTH,
      gap: GAP,
    });

    if (next.hints !== fit.hints || next.overflow.join() !== fit.overflow.join()) {
      setFit(next);
    }
  });

  function openMenu(): void {
    const box = more.current?.getBoundingClientRect();
    if (box) {
      setMenu({ x: box.left, y: box.top - 4 });
    }
  }

  function slotRef(id: string): (element: HTMLElement | null) => void {
    return element => {
      if (element) {
        slotElements.current.set(id, element);
      } else {
        slotElements.current.delete(id);
      }
    };
  }

  return { bar, more, counts, selection, note, hints, fit, menu, setMenu, openMenu, slotRef };
}

// Estimate the width in px of an item that hasn't been measured yet.
function guessWidth(text: string): number {
  return text.length * 6.5 + 26;
}
