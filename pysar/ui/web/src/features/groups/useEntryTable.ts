// Selecting rows in the stage's tables of files and load entries. A row is
// known by its entry: its index among the group's entries. Rows that can't be
// edited have no entry and can't be selected.

import { type KeyboardEvent, type MouseEvent, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { pressed, pressOf, type RowSelection } from "../../ui/itemViews/rowSelection";
import { nextRow } from "../../ui/panel/panelModel";

const ROW = "[data-entry-row]";
const MOVE_KEYS = ["ArrowUp", "ArrowDown", "Home", "End"];

/** A table's selected entries and how the table changes them. */
export interface EntrySelect {
  selection: RowSelection;
  onSelect(selection: RowSelection): void;
}

/** The selection handlers that a table of entries gives its rows. */
export interface EntryTable {
  ref: RefObject<HTMLDivElement | null>;

  /** Move between rows with the arrow keys and select as the keys move. */
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;

  /** Select as a click on the entry's row does with the click's held keys. */
  press(event: MouseEvent, entry: number): void;

  /**
   * Return the entries that an action on the entry's row applies to. That is
   * the whole selection when the row is selected. Any other row gets selected
   * alone first, so the table shows what the action applies to.
   */
  claim(entry: number): readonly number[];
}

const entryOf = (row: HTMLElement): number | null =>
  row.dataset.entry === undefined ? null : Number(row.dataset.entry);

/**
 * Give a table of entries its selection and keyboard handling.
 *
 * selectable lists the entries that can be selected, in the table's order.
 * The table marks every row with data-entry-row and each selectable row with
 * its entry in data-entry. Pass busy while an edit runs. An edit that
 * replaces the focused row moves the focus to the selection afterwards.
 */
export function useEntryTable(select: EntrySelect, selectable: readonly number[], busy: boolean): EntryTable {
  const { selection, onSelect } = select;
  const ref = useRef<HTMLDivElement>(null);

  // The focused row's place and its place in the selection when an edit
  // starts, or null while the focus is outside the table.
  const held = useRef<{ at: number; rank: number } | null>(null);
  const rowsNow = (): HTMLElement[] => [...(ref.current?.querySelectorAll<HTMLElement>(ROW) ?? [])];

  // A layout effect, because a row's menu button is disabled while busy and
  // the browser takes the focus off it right after this render.
  useLayoutEffect(() => {
    if (!busy) {
      return;
    }

    const rows = rowsNow();
    const at = rows.findIndex(row => row.contains(document.activeElement));
    const entry = at < 0 ? null : entryOf(rows[at]!);
    held.current = at < 0 ? null : { at, rank: entry === null ? -1 : selection.rows.indexOf(entry) };
  }, [busy]);

  // An edit replaces the rows it moves or removes, and the focus is lost with
  // them. Put it back on the row that followed the edit, or on the row that
  // now sits at the old place.
  useEffect(() => {
    const was = held.current;
    if (busy || !was) {
      return;
    }

    held.current = null;
    const table = ref.current;
    if (!table || table.contains(document.activeElement)) {
      return;
    }

    const entry = selection.rows[was.rank] ?? selection.rows[0];
    const rows = rowsNow();
    const row = entry === undefined ? undefined : table.querySelector<HTMLElement>(`[data-entry="${entry}"]`);
    (row ?? rows[Math.min(was.at, rows.length - 1)])?.focus();
  }, [busy, selection]);

  return {
    ref,
    onKeyDown: event => {
      if (event.altKey) {
        return;
      }

      if (event.ctrlKey || event.metaKey) {
        if (event.key.toLowerCase() === "a" && !event.shiftKey && selectable.length) {
          event.preventDefault();
          onSelect({ rows: selectable, anchor: selection.anchor ?? selectable[0]! });
        }

        return;
      }

      const rows = rowsNow();
      if (!MOVE_KEYS.includes(event.key) || !rows.length) {
        return;
      }

      const at = rows.findIndex(row => row.contains(document.activeElement));
      const next = rows[nextRow(event.key, at, rows.length)]!;
      event.preventDefault();
      next.focus();
      next.scrollIntoView({ block: "nearest" });

      const entry = entryOf(next);
      if (entry !== null) {
        onSelect(pressed(selection, entry, event.shiftKey ? "range" : "single", selectable));
      }
    },
    press: (event, entry) => {
      // A row's own buttons and links act without changing the selection.
      if (event.target instanceof Element && event.target.closest("button")) {
        return;
      }

      onSelect(pressed(selection, entry, pressOf(event), selectable));
    },
    claim: entry => {
      if (selection.rows.includes(entry)) {
        return selection.rows;
      }

      onSelect({ rows: [entry], anchor: entry });

      return [entry];
    },
  };
}
