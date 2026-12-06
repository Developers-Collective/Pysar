import { type CSSProperties, type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WaveArchiveSummary, WaveList, WaveRow } from "../../../shared/waves";
import { PlayIcon, SmallChevronDownIcon, SmallChevronUpIcon, StopIcon } from "../../ui/icons";
import { keyTarget } from "../soundList/selectionModel";
import styles from "./WaveGrid.module.css";
import { type Column, columnsFor } from "./waveColumns";
import { archiveShortLabel, kept, type WaveSort, type WaveSortKey, waveKey } from "./wavesModel";
import { playHint, playWaveLabel } from "./wavesWords";

// A row's height in px. The .row rule in WaveGrid.module.css sets the same.
const ROW_HEIGHT = 30;

// The height in px of the sticky heading row that the rows scroll under.
const HEADING_HEIGHT = 30;

// Rows drawn above and below the visible ones. A fast scroll then shows rows
// instead of blank space before the next render.
const OVERSCAN = 8;

/** The wave list's waves, their order and what a pick or a key does. */
export interface WaveGridProps {
  archiveId: string;
  list: WaveList;
  rows: readonly WaveRow[];

  /** Whether rows are the waves of one wave archive. */
  scoped: boolean;
  selected: string | null;

  /** The key of this archive's wave that plays, or null. */
  playing: string | null;
  sort: WaveSort;
  onSort(key: WaveSortKey): void;

  /** The user picked a wave with a click or the keys. */
  onPick(row: WaveRow): void;

  /** Play or stop a wave from its play button, a double click or Space. */
  onToggle(row: WaveRow): void;
  onStop(): void;

  /** The user pressed Delete on the selected wave. */
  onDelete(row: WaveRow): void;

  /** The user asked for a wave's menu at a point in the window. */
  onMenu(row: WaveRow, at: { x: number; y: number }): void;

  /** What the list says without rows. */
  empty: string;
}

/**
 * The wave list, with virtualized rows like the sound list's. A click on a
 * column's heading sorts by it. Arrow, Home, End and page keys move the
 * selection. Space plays or stops the selected wave, Escape stops the one
 * that plays and Delete deletes the selected wave.
 */
export function WaveGrid(props: WaveGridProps) {
  const { archiveId, list, rows, scoped, selected, playing, sort, onSort, onPick, onToggle, onStop, onMenu, empty } =
    props;
  const { onDelete } = props;
  const grid = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(() => kept.get(archiveId)?.scrollTop ?? 0);
  const [size, setSize] = useState({ width: 800, height: 480 });
  const frame = useRef(0);
  const scrolled = useRef(scrollTop);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }

    element.scrollTop = kept.get(archiveId)?.scrollTop ?? 0;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      const before = kept.get(archiveId);
      if (before) {
        kept.set(archiveId, { ...before, scrollTop: scrolled.current });
      }
    };
  }, [archiveId]);

  const columns = useMemo(() => columnsFor(size.width, scoped), [size.width, scoped]);
  const style = { "--wave-columns": columns.map(column => column.width).join(" ") } as CSSProperties;
  const indexOf = useMemo(() => new Map(rows.map((row, index) => [waveKey(row), index])), [rows]);
  const at = selected === null ? null : (indexOf.get(selected) ?? null);
  const total = rows.length;
  const start = Math.max(0, Math.floor((scrollTop - HEADING_HEIGHT) / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(total, Math.ceil((scrollTop + size.height) / ROW_HEIGHT) + OVERSCAN);

  // Scroll the row at index into view below the sticky headings.
  function reveal(index: number) {
    const element = viewport.current;
    if (!element) {
      return;
    }

    const top = HEADING_HEIGHT + index * ROW_HEIGHT;
    if (top - HEADING_HEIGHT < element.scrollTop) {
      element.scrollTop = top - HEADING_HEIGHT;
    } else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
    }
  }

  // Scroll the selection into view when its row moves, like after a filter,
  // a sort or a new scope.
  const revealed = useRef<string | null>(null);
  useLayoutEffect(() => {
    const place = `${selected}|${at}|${total}`;
    if (at === null || revealed.current === place) {
      return;
    }

    revealed.current = place;
    reveal(at);
  }, [at, selected, total]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const field = event.target instanceof Element && event.target.closest("input, textarea, select");
    if (event.altKey || event.ctrlKey || event.metaKey || field) {
      return;
    }

    if (event.key === " " && !(event.target instanceof Element && event.target.closest("button"))) {
      event.preventDefault();
      if (at !== null && !event.repeat) {
        onToggle(rows[at]!);
      }
      return;
    }

    if (event.key === "Escape" && playing) {
      event.preventDefault();
      event.stopPropagation();
      onStop();
      return;
    }

    if (!total || event.shiftKey) {
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      if (at !== null && !event.repeat) {
        onDelete(rows[at]!);
      }
      return;
    }

    const page = Math.max(1, Math.floor((size.height - HEADING_HEIGHT) / ROW_HEIGHT));
    const next = keyTarget(event.key, at, total, page);
    if (next === null) {
      return;
    }

    event.preventDefault();
    onPick(rows[next]!);
    reveal(next);
  }

  const rowId = (index: number) => `wave-${archiveId}-${index}`;
  return (
    <div
      ref={grid}
      className={styles.grid}
      role="grid"
      aria-label="Waves"
      tabIndex={0}
      aria-rowcount={total + 1}
      aria-colcount={columns.length}
      aria-activedescendant={at !== null && at >= start && at < end ? rowId(at) : undefined}
      aria-keyshortcuts="ArrowUp ArrowDown Home End PageUp PageDown Space Escape Delete"
      style={style}
      onKeyDown={onKeyDown}
    >
      <div
        ref={viewport}
        className={styles.viewport}
        onScroll={event => {
          scrolled.current = event.currentTarget.scrollTop;
          if (!frame.current) {
            frame.current = requestAnimationFrame(() => {
              frame.current = 0;
              setScrollTop(scrolled.current);
            });
          }
        }}
      >
        <div className={`${styles.row} ${styles.columns}`} role="row" aria-rowindex={1}>
          {columns.map(column => (
            <Heading key={column.key} column={column} sort={column.sort === sort.key ? sort : null} onSort={onSort} />
          ))}
        </div>
        {total === 0 ? (
          <p className={styles.message}>{empty}</p>
        ) : (
          <div className={styles.canvas} role="rowgroup" style={{ height: total * ROW_HEIGHT }}>
            {Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
              const index = start + offset;
              const row = rows[index]!;
              const key = waveKey(row);
              const sounding = key === playing;
              const archive = list.archives[row.archive];
              return (
                <div
                  key={key}
                  id={rowId(index)}
                  className={`${styles.row} ${styles.wave}`}
                  role="row"
                  aria-rowindex={index + 2}
                  aria-selected={key === selected}
                  style={{ top: index * ROW_HEIGHT }}
                  onClick={() => {
                    onPick(row);
                    grid.current?.focus({ preventScroll: true });
                  }}
                  onDoubleClick={() => onToggle(row)}
                  onContextMenu={event => {
                    event.preventDefault();
                    grid.current?.focus({ preventScroll: true });
                    onMenu(row, { x: event.clientX, y: event.clientY });
                  }}
                >
                  {columns.map(column => (
                    <div key={column.key} role="gridcell" data-align={column.align}>
                      {column.key === "index" && !row.error && (
                        <RowPlay
                          row={row}
                          archive={archive}
                          sounding={sounding}
                          onPlay={() => {
                            grid.current?.focus({ preventScroll: true });
                            onToggle(row);
                          }}
                        />
                      )}
                      {column.cell(row, archive)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

interface HeadingProps {
  column: Column;

  /** The list's sort while it sorts by this column, else null. */
  sort: WaveSort | null;
  onSort(key: WaveSortKey): void;
}

/**
 * A column's heading. A sortable one is a button, with the sort's direction
 * beside its title while the list is sorted by it.
 */
function Heading({ column, sort, onSort }: HeadingProps) {
  const key = column.sort;
  if (!key) {
    return (
      <div role="columnheader" aria-label={column.label} title={column.hint} data-align={column.align}>
        {column.title}
      </div>
    );
  }

  const order = !sort ? "none" : sort.direction === "asc" ? "ascending" : "descending";
  return (
    <div role="columnheader" aria-sort={order} data-align={column.align}>
      <button
        type="button"
        className={styles.sortButton}
        aria-label={column.label}
        title={column.hint}
        onClick={() => onSort(key)}
      >
        <span>{column.title}</span>
        {sort && (sort.direction === "asc" ? <SmallChevronUpIcon /> : <SmallChevronDownIcon />)}
      </button>
    </div>
  );
}

interface RowPlayProps {
  row: WaveRow;
  archive: WaveArchiveSummary | undefined;
  sounding: boolean;
  onPlay(): void;
}

// The # cell's play button. It takes the index's place while the row is
// pointed at, selected or playing. A click on it doesn't pick the row first,
// so Autoplay can't start the wave a second time.
function RowPlay({ row, archive, sounding, onPlay }: RowPlayProps) {
  return (
    <button
      type="button"
      className={styles.play}
      data-playing={sounding || undefined}
      tabIndex={-1}
      aria-label={playWaveLabel(sounding, row.index, archive && archiveShortLabel(archive))}
      title={playHint(sounding)}
      onDoubleClick={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation();
        onPlay();
      }}
    >
      {sounding ? <StopIcon /> : <PlayIcon />}
    </button>
  );
}
