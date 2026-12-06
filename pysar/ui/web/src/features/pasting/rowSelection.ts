import type { PastePlan } from "../../../shared/pasting";
import { going } from "./pasteChoices";

/** Selected rows by sound id, and the Shift-click anchor. */
export interface RowSelection {
  ids: ReadonlySet<number>;
  anchor: number | null;
}

export const noSelection: RowSelection = { ids: new Set(), anchor: null };

/**
 * Selection after a click on id, with order as the selectable rows in list
 * order.
 *
 * A plain click selects only id, or clears if id was the only selection. toggle
 * (Cmd/Ctrl) flips id. range (Shift) selects the rows from the anchor to id.
 * With toggle as well, the rows selected before stay selected.
 */
export function selectRow(
  order: readonly number[],
  selection: RowSelection,
  id: number,
  how: { toggle?: boolean; range?: boolean } = {},
): RowSelection {
  if (!order.includes(id)) {
    return selection;
  }

  if (how.range) {
    const anchor = selection.anchor !== null && order.includes(selection.anchor) ? selection.anchor : id;
    const from = order.indexOf(anchor);
    const to = order.indexOf(id);
    const range = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { ids: new Set(how.toggle ? [...selection.ids, ...range] : range), anchor };
  }
  if (how.toggle) {
    const ids = new Set(selection.ids);
    if (ids.has(id)) {
      ids.delete(id);
    } else {
      ids.add(id);
    }
    return { ids, anchor: id };
  }
  if (selection.ids.size === 1 && selection.ids.has(id)) {
    return noSelection;
  }

  return { ids: new Set([id]), anchor: id };
}

/** Unblocked sound ids in plan order. */
export function selectableRows(plan: PastePlan): number[] {
  return going(plan).map(sound => sound.soundId);
}
