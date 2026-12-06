// Group edits share one completion toast and an Undo action, whether they
// start in the file table, a sheet or a drop onto the group list.

import type { GroupEdit, GroupEditResult } from "../../../shared/groups";
import { showToast } from "../../ui/notify/Toasts";
import { undoOf } from "../../ui/notify/undo";
import { editGroup } from "./groupsHost";
import { groupEdited } from "./groupsWords";

/** Apply one group edit and offer Undo when it changes the archive. */
export async function changeGroup(archiveId: string, index: number, edit: GroupEdit): Promise<GroupEditResult> {
  const result = await editGroup(archiveId, index, edit);
  if (!("error" in result) && result.changed) {
    showToast({ text: groupEdited(edit, result.details.label), undo: undoOf(archiveId, result.undo) });
  }

  return result;
}
