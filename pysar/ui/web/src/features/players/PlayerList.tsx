import { type RefObject, useEffect, useRef } from "react";
import type { PlayerDetails, PlayerRow } from "../../../shared/players";
import { count } from "../../core/wording/words";
import { SmallChevronDownIcon, SmallChevronUpIcon, WarningIcon } from "../../ui/icons";
import type { RowActions } from "../../ui/itemViews/listRowActions";
import { type RowEditProps, useRowEditing } from "../../ui/itemViews/useRowEditing";
import { moveBetweenRows } from "../../ui/panel/PanelParts";
import { ResizableColumn } from "../../ui/panel/ResizableColumn";
import { formatBytes } from "../details/useSoundDetails";
import styles from "./PlayersView.module.css";
import { type PlayerSort, type PlayerSortKey, type PlayerWarning, playerRowWarning } from "./playersModel";
import { CATEGORY_SOUNDS_HINT, MAX_HINT, playerRowTitle, SOUNDS_HINT, sortLabel, WARNING_TITLES } from "./playersWords";

/** The players the list shows, their order and what a pick does. */
export interface PlayerListProps {
  archiveId: string;

  /** The listbox, for focusing its picked row from outside. */
  listRef: RefObject<HTMLDivElement | null>;
  rows: readonly PlayerRow[];

  /** Whether the rows are JAudio categories. Those store no limits. */
  categories: boolean;

  /** The picked player's ID, or null while rows is empty. */
  picked: number | null;
  sort: PlayerSort;
  onSort(key: PlayerSortKey): void;
  onPick(index: number): void;

  /** The details of the players that loaded, by ID, for the rows' warnings. */
  known: ReadonlyMap<number, PlayerDetails>;

  /**
   * What the row of the player with an ID offers besides picking it: rename,
   * move and delete. Null in an archive that takes no such edits.
   */
  actions(index: number): RowActions | null;

  /** What the list says without rows. */
  empty: string;
}

interface Column {
  key: PlayerSortKey;
  title: string;
  end?: boolean;
  hint?: string;
}

const PLAYER_COLUMNS: readonly Column[] = [
  { key: "index", title: "#", end: true },
  { key: "name", title: "Player" },
  { key: "count", title: "Max", end: true, hint: MAX_HINT },
  { key: "sounds", title: "Sounds", end: true, hint: SOUNDS_HINT },
];

const CATEGORY_COLUMNS: readonly Column[] = [
  { key: "index", title: "#", end: true },
  { key: "name", title: "Category" },
  { key: "sounds", title: "Sounds", end: true, hint: CATEGORY_SOUNDS_HINT },
];

// The narrowest the list gets in px. It leaves the names some room beside
// the other columns. Categories have one column less.
const MIN_WIDTH = 220;
const CATEGORY_MIN_WIDTH = 180;

/**
 * The archive's players as single-line rows under headings that sort them. A
 * click on a heading sorts by its column. The arrow keys, Home and End move
 * the pick from row to row.
 *
 * The list starts as wide as its longest name. Dragging its edge resizes it.
 *
 * A row's right-click menu renames, moves and deletes its player. F2, Alt
 * with an arrow and Delete do the same. In ID order a row also drags to
 * another place.
 */
export function PlayerList({
  archiveId,
  listRef,
  rows,
  categories,
  picked,
  sort,
  onSort,
  onPick,
  known,
  actions,
  empty,
}: PlayerListProps) {
  const columns = categories ? CATEGORY_COLUMNS : PLAYER_COLUMNS;
  const title = categories ? "Categories" : "Players";
  const listId = `player-list-${archiveId}`;
  const scroller = useRef<HTMLDivElement>(null);
  const editing = useRowEditing({ scroller, rows: "[data-row]", label: title, actions, onPick });

  // Keep the picked row in view after a sort, a filter or a pick from the
  // keys. An edit can move the picked row. The keys then go on from it.
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>("[aria-selected='true']");
    row?.scrollIntoView({ block: "nearest" });
    if (row && list?.contains(document.activeElement) && document.activeElement !== row) {
      row.focus();
    }
  }, [listRef, picked, rows]);

  return (
    <ResizableColumn
      archiveId={archiveId}
      title={title}
      controls={listId}
      className={styles.column}
      min={categories ? CATEGORY_MIN_WIDTH : MIN_WIDTH}
    >
      <div ref={scroller} className={styles.players} data-categories={categories || undefined} {...editing.scroller}>
        <div className={styles.columns}>
          {columns.map(column => (
            <SortButton key={column.key} column={column} sort={sort} onSort={onSort} />
          ))}
        </div>
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={title}
          onKeyDown={event => moveBetweenRows(event, listRef.current, "[data-row]")}
        >
          {rows.map((row, at) => (
            <PlayerOption
              key={row.index}
              row={row}
              categories={categories}
              picked={row.index === picked}
              warning={playerRowWarning(row, known)}
              edit={editing.row(row.index, at, rows.length)}
              onPick={onPick}
            />
          ))}
        </div>
        {!rows.length && <p className={styles.message}>{empty}</p>}
        {editing.menu}
      </div>
    </ResizableColumn>
  );
}

interface SortButtonProps {
  column: Column;
  sort: PlayerSort;
  onSort(key: PlayerSortKey): void;
}

// A column's heading. The sort's chevron follows the title of the column the
// list is sorted by.
function SortButton({ column, sort, onSort }: SortButtonProps) {
  const direction = sort.key === column.key ? sort.direction : null;

  return (
    <button
      type="button"
      className={styles.sortButton}
      data-align={column.end ? "end" : undefined}
      data-sorted={direction ? "" : undefined}
      aria-label={sortLabel(column.key, direction)}
      title={column.hint}
      onClick={() => onSort(column.key)}
    >
      <span>{column.title}</span>
      {direction && (direction === "asc" ? <SmallChevronUpIcon /> : <SmallChevronDownIcon />)}
    </button>
  );
}

interface PlayerOptionProps {
  row: PlayerRow;
  categories: boolean;
  picked: boolean;
  warning: PlayerWarning | null;

  /** The row's menu, keys and drag marks. */
  edit: RowEditProps;
  onPick(index: number): void;
}

// A player's row. Only the picked row is in the tab order. Moving the focus
// onto a row picks it, so the arrow keys pick as they move.
function PlayerOption({ row, categories, picked, warning, edit, onPick }: PlayerOptionProps) {
  const heap = row.heapSize === null ? null : formatBytes(row.heapSize);
  const blocked = row.playableSoundCount === 0 && row.soundCount > 0;

  return (
    <div
      className={styles.row}
      role="option"
      aria-selected={picked}
      data-row=""
      tabIndex={picked ? 0 : -1}
      title={playerRowTitle(row, heap)}
      {...edit}
      onFocus={() => {
        if (!picked) {
          onPick(row.index);
        }
      }}
      onClick={() => onPick(row.index)}
    >
      <span className={styles.index}>{row.index}</span>
      <span className={styles.name}>
        <span className={styles.label} data-unnamed={row.name === null || undefined}>
          {row.label}
        </span>
        {warning && (
          <span
            className={styles.warning}
            role="img"
            aria-label={WARNING_TITLES[warning]}
            title={WARNING_TITLES[warning]}
          >
            <WarningIcon />
          </span>
        )}
      </span>
      {!categories && (
        <span className={styles.amount} data-warning={blocked || undefined}>
          {row.playableSoundCount === null ? "–" : count(row.playableSoundCount)}
        </span>
      )}
      <span className={styles.amount}>{count(row.soundCount)}</span>
    </div>
  );
}
