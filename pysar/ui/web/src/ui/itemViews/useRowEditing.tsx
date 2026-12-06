// What every row of an editable list shares: its right-click menu, its keys
// and its marks while a row is dragged to another place.

import { type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject, useState } from "react";
import { ContextMenu, type ContextMenuItem } from "../menus/ContextMenu";
import { type RowActions, rowKey, rowMenuItems } from "./listRowActions";
import { type RowDragHandlers, useRowDrag } from "./useRowDrag";

/** The props a row adds for its menu, its keys and a drag. */
export interface RowEditProps {
  onContextMenu(event: MouseEvent): void;
  onKeyDown(event: KeyboardEvent): void;
  "data-drop": "before" | "after" | undefined;
  "data-dragging": true | undefined;
}

/** A list's handlers, its rows' props and its open menu. */
export interface RowEditing {
  /** Pointer handlers for the element that scrolls the rows. */
  scroller: RowDragHandlers;

  /** The props of the row with an ID at a place among count shown rows. */
  row(index: number, at: number, count: number): RowEditProps;

  /** The open row menu. Render it once inside the list. */
  menu: ReactNode;
}

/** The list whose rows are edited, and what its rows offer. */
export interface RowEditingOptions {
  scroller: RefObject<HTMLElement | null>;

  /** Selects the rows inside the scroller, like "[data-row]". */
  rows: string;

  /** The menu's accessible name, like "Group". */
  label: string;

  /** What the row with an ID offers, or null for a list that takes no edits. */
  actions(index: number): RowActions | null;

  /** The view's own menu items for a row, like Show sounds. */
  own?(index: number): readonly ContextMenuItem[];

  /** Pick the row that a right-click opens the menu on. */
  onPick(index: number): void;
}

/** The row a right-click opened the menu on, and where the click was. */
interface RowMenu {
  index: number;
  x: number;
  y: number;
}

/**
 * Give a list's rows their right-click menu, their keys and drag reordering.
 * Rows drag only while the list shows every item in ID order.
 */
export function useRowEditing(options: RowEditingOptions): RowEditing {
  const { scroller, rows, label, actions, own, onPick } = options;
  const [menu, setMenu] = useState<RowMenu | null>(null);
  const first = actions(0);
  const draggable = Boolean(first?.can.move && first.ordered);
  const drag = useRowDrag(scroller, rows, draggable, (from, to) => actions(from)?.onMove(to));
  const opened = menu && actions(menu.index);
  const items = menu && opened ? rowMenuItems(opened, own?.(menu.index)) : [];

  function rowProps(index: number, at: number, count: number): RowEditProps {
    const onContextMenu = (event: MouseEvent): void => {
      event.preventDefault();
      onPick(index);
      setMenu({ index, x: event.clientX, y: event.clientY });
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      const row = actions(index);
      if (row) {
        rowKey(event, row);
      }
    };

    return {
      onContextMenu,
      onKeyDown,
      "data-drop": drag.mark(at, count),
      "data-dragging": drag.dragged(at) || undefined,
    };
  }

  const menuElement = menu && items.length > 0 && (
    <ContextMenu x={menu.x} y={menu.y} label={label} items={items} onClose={() => setMenu(null)} />
  );

  return { scroller: drag.handlers, row: rowProps, menu: menuElement };
}
