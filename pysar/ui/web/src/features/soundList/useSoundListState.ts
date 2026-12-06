import { type RefObject, type UIEvent, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { isNarrowed } from "./listViewModel";
import type { SoundDataSource } from "./SoundDataSource";

/**
 * Hold the list's view: the applied search, the scroll position, the measured
 * height, the selected row and the row count. The other list hooks read and
 * set this state.
 *
 * The list starts from the view that source saved when the archive's list
 * last showed.
 */
export function useSoundListState(
  inputQuery: string,
  types: number,
  source: SoundDataSource,
  archive: ArchiveDocument,
  viewport: RefObject<HTMLDivElement | null>,
) {
  // query is the search that the rows show. A typed search reaches it after a
  // short pause, while normalizedQuery follows every keystroke.
  const normalizedQuery = inputQuery.trim().slice(0, 512);
  const [query, setQuery] = useState(normalizedQuery);
  const filterKey = JSON.stringify([query, types]);
  const previousFilter = useRef(filterKey);
  const previousArchive = useRef<string | null>(null);

  const initialView = source.view(archive.id, query, types);
  const grid = useRef<HTMLDivElement>(null);
  const view = useRef(initialView);
  const frame = useRef(0);
  const [scrollTop, setScrollTop] = useState(initialView.scrollTop);
  const [height, setHeight] = useState(480);
  const [selected, setSelected] = useState<number | null>(initialView.selected);
  const [total, setTotal] = useState<number | null>(() => {
    const unfiltered = isNarrowed(query, types) ? null : archive.summary.sound_count;
    return source.total(archive.id, query, types) ?? initialView.total ?? unfiltered;
  });
  const [, redraw] = useState(0);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  // Keep the scroll position in view at once, but render the rows in view
  // once per frame.
  function onScroll(event: UIEvent<HTMLDivElement>): void {
    view.current = { ...view.current, scrollTop: event.currentTarget.scrollTop };
    if (frame.current) {
      return;
    }

    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      setScrollTop(view.current.scrollTop);
    });
  }

  function reload(): void {
    setError("");
    setRetry(value => value + 1);
  }

  return {
    initialView,
    view,
    normalizedQuery,
    query,
    setQuery,
    filterKey,
    previousFilter,
    previousArchive,
    grid,
    viewport,
    frame,
    scrollTop,
    setScrollTop,
    onScroll,
    height,
    setHeight,
    selected,
    setSelected,
    total,
    setTotal,
    redraw,
    error,
    setError,
    retry,
    reload,
  };
}

/** The list's view state that the list's hooks share. */
export type ListViewState = ReturnType<typeof useSoundListState>;
