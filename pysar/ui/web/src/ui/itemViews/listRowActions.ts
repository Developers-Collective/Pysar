// What a row of a view's list offers besides picking it: its right-click menu
// and its keys. F2 renames, Delete deletes and Alt with an arrow moves the
// row by one. Dragging a row moves it too, and the menu's Move up and Move
// down do the same without a pointer.

import type { KeyboardEvent } from "react";
import type { ListPermissions } from "../../../shared/listEdits";
import type { ContextMenuItem } from "../menus/ContextMenu";
import { MOVE_NEEDS_ORDER, newItemLabel } from "./listWords";

const SEPARATOR: ContextMenuItem = { separator: true };
const MOVE_STEPS: Record<string, number> = { ArrowUp: -1, ArrowDown: 1 };

/** The permissions of a list that takes no edits, like before it loads. */
export const NO_LIST_EDITS: ListPermissions = { add: false, move: false, remove: false, rename: false };

/** A list's row and what its menu and keys run. */
export interface RowActions {
  can: ListPermissions;

  /** What the list calls one item, like "group". */
  one: string;

  /** The row's ID and the number of items in the archive. */
  index: number;
  total: number;

  /**
   * Whether the list shows every item in ID order. Only then does a place
   * in the list say which ID a moved row gets.
   */
  ordered: boolean;
  onAdd(): void;
  onRename(): void;
  onMove(to: number): void;
  onDelete(): void;
}

/**
 * Build a row's right-click menu. New comes first, then Rename with the two
 * moves. The view's own items follow, and Delete is last. Items the archive
 * doesn't take are left out.
 */
export function rowMenuItems(row: RowActions, own: readonly ContextMenuItem[] = []): ContextMenuItem[] {
  const { can, index, total, ordered } = row;
  const groups: ContextMenuItem[][] = [];
  if (can.add) {
    groups.push([{ title: newItemLabel(row.one), run: row.onAdd }]);
  }

  const edits: ContextMenuItem[] = [];
  if (can.rename) {
    edits.push({ title: "Rename…", run: row.onRename });
  }

  if (can.move) {
    const hint = ordered ? undefined : MOVE_NEEDS_ORDER;
    edits.push(
      { title: "Move up", enabled: ordered && index > 0, hint, run: () => row.onMove(index - 1) },
      { title: "Move down", enabled: ordered && index < total - 1, hint, run: () => row.onMove(index + 1) },
    );
  }

  groups.push(edits, [...own]);
  if (can.remove) {
    groups.push([{ title: "Delete", run: row.onDelete }]);
  }

  const items: ContextMenuItem[] = [];
  for (const group of groups) {
    if (group.length === 0) {
      continue;
    }

    if (items.length > 0) {
      items.push(SEPARATOR);
    }

    items.push(...group);
  }

  return items;
}

/**
 * Run a row's key: F2 renames, Delete or Backspace deletes, and Alt with Up
 * or Down moves the row by one. Return whether the key was used.
 */
export function rowKey(event: KeyboardEvent, row: RowActions): boolean {
  const { can, index, total } = row;
  const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
  const step = MOVE_STEPS[event.key];
  if (plain && event.key === "F2" && can.rename) {
    row.onRename();
  } else if (plain && (event.key === "Delete" || event.key === "Backspace") && can.remove) {
    row.onDelete();
  } else if (event.altKey && !event.ctrlKey && !event.metaKey && step !== undefined && can.move && row.ordered) {
    const to = index + step;
    if (to >= 0 && to < total) {
      row.onMove(to);
    }
  } else {
    return false;
  }

  event.preventDefault();

  return true;
}
