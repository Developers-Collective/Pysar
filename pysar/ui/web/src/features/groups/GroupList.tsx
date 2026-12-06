import { type ReactElement, type RefObject, useEffect, useRef, useState } from "react";
import type { GroupRow } from "../../../shared/groups";
import { SmallChevronDownIcon, SmallChevronUpIcon, WarningIcon } from "../../ui/icons";
import type { RowActions } from "../../ui/itemViews/listRowActions";
import { type RowEditProps, useRowEditing } from "../../ui/itemViews/useRowEditing";
import { moveBetweenRows } from "../../ui/panel/PanelParts";
import { ResizableColumn } from "../../ui/panel/ResizableColumn";
import { formatBytes } from "../details/useSoundDetails";
import styles from "./GroupsView.module.css";
import { GROUP_FILE_DRAG, type GroupFileDrag, readGroupFileDrag } from "./groupFileDrag";
import type { GroupSort, GroupSortKey, GroupWarning } from "./groupsModel";
import { rowTitle, SIZE_HINT, sortLabel, WARNING_TITLES } from "./groupsWords";

/** The groups the list shows, their order and what a pick does. */
export interface GroupListProps {
  archiveId: string;

  /** The listbox, for focusing its picked row from outside. */
  listRef: RefObject<HTMLDivElement | null>;
  rows: readonly GroupRow[];

  /** The picked group's ID, or null while rows is empty. */
  picked: number | null;
  sort: GroupSort;
  onSort(key: GroupSortKey): void;
  onPick(index: number): void;

  /** The warnings of the groups that show one, by ID. */
  warnings: ReadonlyMap<number, GroupWarning>;

  /**
   * What the row of the group with an ID offers besides picking it: rename,
   * move and delete. Null in an archive that takes no such edits.
   */
  actions(index: number): RowActions | null;

  /** What the list says without rows. */
  empty: string;
  acceptsFiles: boolean;
  onFileDrop(drag: GroupFileDrag, destination: number): void;
}

interface Column {
  key: GroupSortKey;
  title: string;
  end?: boolean;
  hint?: string;
}

const COLUMNS: readonly Column[] = [
  { key: "index", title: "#", end: true },
  { key: "name", title: "Group" },
  { key: "size", title: "Size", end: true, hint: SIZE_HINT },
];

// The narrowest the list gets in px. It leaves the names some room beside
// the ID and the size.
const MIN_WIDTH = 180;

/**
 * The archive's groups as single-line rows under headings that sort them. A
 * click on a heading sorts by its column. The arrow keys, Home and End move
 * the pick from row to row.
 *
 * The list starts as wide as its longest name. Dragging its edge resizes it.
 *
 * A row's right-click menu renames, moves and deletes its group. F2, Alt
 * with an arrow and Delete do the same. In ID order a row also drags to
 * another place.
 */
export function GroupList(props: GroupListProps): ReactElement {
  const { archiveId, listRef, rows, picked, sort, onSort, onPick, warnings, actions, empty } = props;
  const { acceptsFiles, onFileDrop } = props;
  const listId = `group-list-${archiveId}`;
  const scroller = useRef<HTMLDivElement>(null);
  const editing = useRowEditing({ scroller, rows: "[data-row]", label: "Group", actions, onPick });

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
    <ResizableColumn archiveId={archiveId} title="Groups" controls={listId} className={styles.column} min={MIN_WIDTH}>
      <div ref={scroller} className={styles.groups} {...editing.scroller}>
        <div className={styles.columns}>
          {COLUMNS.map(column => (
            <SortButton key={column.key} column={column} sort={sort} onSort={onSort} />
          ))}
        </div>
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Groups"
          onKeyDown={event => moveBetweenRows(event, listRef.current, "[data-row]")}
        >
          {rows.map((row, at) => (
            <GroupOption
              key={row.index}
              row={row}
              picked={row.index === picked}
              warning={warnings.get(row.index) ?? null}
              edit={editing.row(row.index, at, rows.length)}
              onPick={onPick}
              archiveId={archiveId}
              acceptsFiles={acceptsFiles}
              onFileDrop={onFileDrop}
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
  sort: GroupSort;
  onSort(key: GroupSortKey): void;
}

// A column's heading. The sort's chevron follows the title of the column the
// list is sorted by.
function SortButton({ column, sort, onSort }: SortButtonProps): ReactElement {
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

interface GroupOptionProps {
  archiveId: string;
  acceptsFiles: boolean;
  onFileDrop(drag: GroupFileDrag, destination: number): void;
  row: GroupRow;
  picked: boolean;
  warning: GroupWarning | null;

  /** The row's menu, keys and drag marks. */
  edit: RowEditProps;
  onPick(index: number): void;
}

// A group's row. Only the picked row is in the tab order. Moving the focus
// onto a row picks it, so the arrow keys pick as they move.
function GroupOption(props: GroupOptionProps): ReactElement {
  const { row, picked, warning, edit, onPick, archiveId, acceptsFiles, onFileDrop } = props;
  const [receiving, setReceiving] = useState(false);

  return (
    <div
      className={styles.row}
      role="option"
      aria-selected={picked}
      data-row=""
      tabIndex={picked ? 0 : -1}
      title={rowTitle(row.fileCount, row.soundCount)}
      {...edit}
      data-file-drop={receiving || undefined}
      onDragOver={event => {
        if (acceptsFiles && event.dataTransfer.types.includes(GROUP_FILE_DRAG)) {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "move";
          setReceiving(true);
        }
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setReceiving(false);
        }
      }}
      onDrop={event => {
        setReceiving(false);
        if (!event.dataTransfer.types.includes(GROUP_FILE_DRAG)) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
        const drag = readGroupFileDrag(event.dataTransfer.getData(GROUP_FILE_DRAG));
        if (acceptsFiles && drag && drag.archiveId === archiveId && drag.group !== row.index) {
          onFileDrop(drag, row.index);
        }
      }}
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
      <span className={styles.size}>{formatBytes(row.size)}</span>
    </div>
  );
}
