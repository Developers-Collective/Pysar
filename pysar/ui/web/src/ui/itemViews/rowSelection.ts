// Selecting several rows of a table the way file managers do. A click picks
// one row. Ctrl-click, or Command-click on macOS, adds or drops a row.
// Shift-click picks everything from the last picked row to the clicked one.

/** A table's selected rows and the row that a Shift-click extends from. */
export interface RowSelection {
  rows: readonly number[];
  anchor: number | null;
}

export const NO_ROWS: RowSelection = { rows: [], anchor: null };

/** How a press on a row changes the selection. */
export type Press = "single" | "toggle" | "range";

/** The modifier keys of a click or a key press. */
export interface HeldKeys {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** Read how an event selects. Shift extends, and Ctrl or Command toggles. */
export function pressOf(event: HeldKeys): Press {
  if (event.shiftKey) {
    return "range";
  }

  return event.ctrlKey || event.metaKey ? "toggle" : "single";
}

/**
 * Return the selection after a press on a row.
 *
 * selectable lists the rows that can be selected, in the table's order. A
 * range runs along it from the anchor to the pressed row. Without an anchor
 * the range is the pressed row alone.
 */
export function pressed(
  selection: RowSelection,
  row: number,
  press: Press,
  selectable: readonly number[],
): RowSelection {
  if (press === "toggle") {
    const has = selection.rows.includes(row);
    const rows = has ? selection.rows.filter(each => each !== row) : [...selection.rows, row];

    return { rows: selectable.filter(each => rows.includes(each)), anchor: row };
  }

  const from = selection.anchor === null ? -1 : selectable.indexOf(selection.anchor);
  const to = selectable.indexOf(row);
  if (press === "range" && from >= 0 && to >= 0) {
    return { rows: selectable.slice(Math.min(from, to), Math.max(from, to) + 1), anchor: selection.anchor };
  }

  return { rows: [row], anchor: row };
}

/**
 * Return whether shiftedOrder() would move a row. It would when some selected
 * row has an unselected row on the side it moves to.
 */
export function canShift(count: number, selected: readonly number[], by: -1 | 1): boolean {
  if (selected.length === 0) {
    return false;
  }

  if (by < 0) {
    return Math.max(...selected) >= selected.length;
  }

  return Math.min(...selected) < count - selected.length;
}

/**
 * Move the selected rows one place up or down in a list of count rows.
 *
 * Return the new order as the rows' old places, or null when no selected row
 * can move, like at the list's top. Selected rows next to each other move as
 * a block.
 */
export function shiftedOrder(count: number, selected: readonly number[], by: -1 | 1): number[] | null {
  const order = Array.from({ length: count }, (_, at) => at);
  const picked = new Set(selected);
  const start = by < 0 ? 1 : count - 2;
  let moved = false;
  for (let at = start; at >= 0 && at < count; at -= by) {
    const row = order[at]!;
    const beside = order[at + by]!;
    if (picked.has(row) && !picked.has(beside)) {
      order[at] = beside;
      order[at + by] = row;
      moved = true;
    }
  }

  return moved ? order : null;
}

/** Return where the selected rows sit in an order from shiftedOrder(). */
export function placesIn(order: readonly number[], selected: readonly number[]): number[] {
  const picked = new Set(selected);
  const places: number[] = [];
  for (const [place, row] of order.entries()) {
    if (picked.has(row)) {
      places.push(place);
    }
  }

  return places;
}
