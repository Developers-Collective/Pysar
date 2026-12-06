import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

// The sound list's grid takes focus when the search has no control to return
// to. Keep the selector in sync with SoundList.tsx.
const SOUND_LIST = '[role="grid"][aria-label="Sounds"]';

interface SearchFieldOptions {
  input: RefObject<HTMLInputElement | null>;
  field: RefObject<HTMLDivElement | null>;
  selection: RefObject<[number, number] | null>;
  focused: boolean;
  chipCount: number;
  returnTo: RefObject<HTMLElement | null>;
}

/** Where focus goes when Enter or Escape leaves the search field. */
export interface SearchReturn {
  /** The control that opened the search. Null sends focus to the sound list. */
  returnTo: RefObject<HTMLElement | null>;

  /** Blur the field and focus returnTo, or the sound list when it's gone. */
  leave(): void;
}

/**
 * Apply pending text selections and sync focus and fades with the DOM.
 * Return the function that updates the fades after the field scrolls.
 */
export function useSearchField({
  input,
  field,
  selection,
  focused,
  chipCount,
  returnTo,
}: SearchFieldOptions): () => void {
  // The title bar and menu band take no focus when pressed. Blur the search
  // on outside presses so those areas can still end editing.
  useEffect(() => {
    if (!focused) {
      return;
    }

    function away(event: PointerEvent): void {
      const form = input.current?.form;
      if (form && event.target instanceof Node && form.contains(event.target)) {
        return;
      }

      returnTo.current = null;
      input.current?.blur();
    }

    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [focused]);

  // An edit asks for a selection that can only apply once React has written
  // the new text into the input.
  useLayoutEffect(() => {
    const at = selection.current;
    if (!at || !input.current) {
      return;
    }

    selection.current = null;
    input.current.setSelectionRange(at[0], at[1]);
  });

  // Scroll to the end while focused and to the start otherwise.
  useLayoutEffect(() => {
    const element = field.current;
    if (element) {
      element.scrollLeft = focused ? element.scrollWidth : 0;
    }

    markCut();
  }, [chipCount, focused]);

  // data-cut fades the overflowing edges.
  function markCut(): void {
    const element = field.current;
    if (!element) {
      return;
    }

    const start = element.scrollLeft > 1;
    const end = element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    const cut = cutEdges(start, end);
    if ((element.dataset.cut ?? "") === cut) {
      return;
    }

    if (cut) {
      element.dataset.cut = cut;
    } else {
      delete element.dataset.cut;
    }
  }

  useLayoutEffect(markCut);

  return markCut;
}

/** Remember where to return focus after Enter or Escape leaves the search. */
export function useSearchReturn(input: RefObject<HTMLInputElement | null>): SearchReturn {
  const returnTo = useRef<HTMLElement | null>(null);

  function leave(): void {
    let back = returnTo.current;
    if (!back?.isConnected) {
      back = document.querySelector<HTMLElement>(SOUND_LIST);
    }

    returnTo.current = null;
    input.current?.blur();
    back?.focus({ preventScroll: true });
  }

  return { returnTo, leave };
}

/**
 * Keep a suggestion or command popover inside the window and scroll its
 * highlighted row into view. Return the ref for the popover element.
 */
export function useSearchPopover(listId: string, highlighted: number): RefObject<HTMLDivElement | null> {
  const popover = useRef<HTMLDivElement>(null);

  // Shift the popover left by what crosses the window's edge, with 8 px to
  // spare. -1 is the default offset in ArchiveSearch.module.css.
  useLayoutEffect(() => {
    const element = popover.current;
    if (!element) {
      return;
    }

    element.style.removeProperty("--popover-left");
    const over = element.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
    if (over > 0) {
      element.style.setProperty("--popover-left", `${-1 - over}px`);
    }
  });

  useEffect(() => {
    if (highlighted >= 0) {
      document.getElementById(`${listId}-${highlighted}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [highlighted, listId]);

  return popover;
}

/** Name the edges where the field's content overflows: start, end or both. */
function cutEdges(start: boolean, end: boolean): string {
  if (start && end) {
    return "both";
  }

  if (start) {
    return "start";
  }

  return end ? "end" : "";
}
