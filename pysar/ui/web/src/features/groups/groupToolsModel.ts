// The Groups view's buttons in the toolbar. They act on the files or load
// entries selected in the stage's table, so a move needs no drag and no menu.
// While the group list was picked in last, they act on the picked group.

import type { GroupDetails } from "../../../shared/groups";
import type { ListPermissions } from "../../../shared/listEdits";
import { currentPlatform, keysText, type Platform } from "../../core/commands/commandTable";
import { MOVE_NEEDS_ORDER } from "../../ui/itemViews/listWords";
import { canShift } from "../../ui/itemViews/rowSelection";
import type { GroupTab } from "./groupsModel";
import {
  ALREADY_FIRST,
  ALREADY_LAST,
  DELETE_NAME,
  deleteGroupHint,
  MOVE_NAME,
  moveGroupHint,
  moveHint,
  NO_ENTRY,
  NO_LOAD_ORDER,
  NO_OTHER_GROUP,
  REMOVE_NAME,
  removeHint,
  WORKS_ON,
} from "./groupsWords";

export type GroupToolId = "move" | "up" | "down" | "remove";

/** One toolbar button of the Groups view and how it stands right now. */
export interface GroupTool {
  id: GroupToolId;

  /** The button's text while the toolbar has room for names. */
  name: string;

  /** The button's hint, like "Remove 3 files from the group". */
  label: string;

  /** The shortcut for the same action on a focused row, in display notation. */
  shortcut?: string;

  /** Why it can't run. Not set while enabled. */
  reason?: string;
}

/** The picked group as the group list shows it. */
export interface PickedGroup {
  label: string;
  can: ListPermissions;

  /** The group's ID and the number of groups in the archive. */
  index: number;
  total: number;

  /** Whether the list shows every group in ID order, so a group can move. */
  ordered: boolean;
}

/** What the view shows, for the buttons to act on. */
export interface GroupToolContext {
  can: GroupDetails["can"];
  group: PickedGroup;

  /** Whether the buttons act on the table's rows and not on the group. */
  onEntries: boolean;

  /** The table that the stage shows. */
  tab: GroupTab;

  /** The selected entries of that table. */
  selected: readonly number[];

  /** How many rows that table has. */
  total: number;
}

/**
 * The toolbar's buttons for a group, in their groups: the moves, then Remove.
 *
 * Move to group takes the selected files or load entries to another group.
 * The other buttons act on the same selection while onEntries is set, and on
 * the picked group otherwise. Remove is then named Delete.
 *
 * There are no buttons where nothing can be edited, like in a read-only
 * archive. Otherwise the buttons stay in place and the ones that can't run
 * now are disabled with a reason.
 */
export function groupTools(context: GroupToolContext, platform: Platform = currentPlatform()): GroupTool[][] {
  const { can, group } = context;
  const contents = can.removeFiles || can.removeLoads;
  const tools = context.onEntries ? entryTools(context) : groupOnlyTools(context);
  const keys: Partial<Record<GroupToolId, string>> = { up: "Alt+↑", down: "Alt+↓", remove: "Del" };

  const shown = tools.filter(tool => {
    if (tool.id === "move") {
      return contents;
    }

    return tool.id === "remove" ? contents || group.can.remove : can.removeFiles || group.can.move;
  });
  const keyed = shown.map(tool => {
    const combo = keys[tool.id];

    return combo ? { ...tool, shortcut: keysText(combo, platform) } : tool;
  });

  const moves = keyed.filter(tool => tool.id !== "remove");
  const last = keyed.filter(tool => tool.id === "remove");

  return [moves, last].filter(each => each.length > 0);
}

// Why no button can act on the table's rows: the table takes no edits, or
// none of its rows is selected.
function blockedReason({ can, tab, selected }: GroupToolContext): string | undefined {
  const editable = tab === "files" ? can.removeFiles : can.removeLoads;
  if (!editable) {
    return WORKS_ON[tab === "files" ? "loads" : "files"];
  }

  return selected.length ? undefined : NO_ENTRY[tab];
}

function moveTool(context: GroupToolContext): GroupTool {
  const { tab, selected, group } = context;
  const others = group.total > 1 ? undefined : NO_OTHER_GROUP;

  return {
    id: "move",
    name: MOVE_NAME,
    label: moveHint(tab, selected.length),
    reason: blockedReason(context) ?? others,
  };
}

// The buttons on the selected files or load entries.
function entryTools(context: GroupToolContext): GroupTool[] {
  const { tab, selected, total } = context;
  const blocked = blockedReason(context);
  const shift = (id: "up" | "down", name: string, by: -1 | 1, edge: string): GroupTool => {
    const unordered = tab === "files" ? undefined : NO_LOAD_ORDER;
    const stuck = canShift(total, selected, by) ? undefined : edge;

    return { id, name, label: name, reason: unordered ?? blocked ?? stuck };
  };

  return [
    moveTool(context),
    shift("up", "Move up", -1, ALREADY_FIRST),
    shift("down", "Move down", 1, ALREADY_LAST),
    { id: "remove", name: REMOVE_NAME, label: removeHint(tab, selected.length), reason: blocked },
  ];
}

// The buttons on the picked group. Where the archive takes no such edit of
// its group list, the button waits for a selection in the table instead.
function groupOnlyTools(context: GroupToolContext): GroupTool[] {
  const { group, tab } = context;
  const waits = blockedReason({ ...context, selected: [] });
  const shift = (id: "up" | "down", name: string, by: -1 | 1, edge: string): GroupTool => {
    if (!group.can.move) {
      return { id, name, label: name, reason: waits };
    }

    const to = group.index + by;
    const stuck = to < 0 || to >= group.total ? edge : undefined;

    return { id, name, label: moveGroupHint(group.label, by), reason: group.ordered ? stuck : MOVE_NEEDS_ORDER };
  };
  const remove: GroupTool = group.can.remove
    ? { id: "remove", name: DELETE_NAME, label: deleteGroupHint(group.label) }
    : { id: "remove", name: REMOVE_NAME, label: removeHint(tab, 0), reason: waits };

  return [
    moveTool({ ...context, selected: [] }),
    shift("up", "Move up", -1, ALREADY_FIRST),
    shift("down", "Move down", 1, ALREADY_LAST),
    remove,
  ];
}
