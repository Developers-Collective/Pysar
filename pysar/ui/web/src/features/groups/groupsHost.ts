// Host RPC calls for the Groups view.

import type { SoundPage } from "../../../shared/archives";
import type { GroupDetails, GroupEdit, GroupEditResult, GroupFileChoices, GroupList } from "../../../shared/groups";
import { host, hostOr } from "../../core/hostBridge";
import { type ListHost, listHostOf } from "../../ui/itemViews/useListEdits";

/**
 * Fetch a page of the sounds that a group could load and doesn't load yet,
 * in ID order. text narrows them to the names and IDs that contain it.
 */
export const getSoundsOutside = (
  id: string,
  group: number,
  offset: number,
  limit: number,
  text: string,
): Promise<SoundPage | null> => host("getSoundPage", id, offset, limit, { text, outsideGroup: group });

export const getGroups = (id: string): Promise<GroupList | null> => hostOr("getGroups", null, id);

export const getGroup = (id: string, groupIndex: number): Promise<GroupDetails | null> =>
  hostOr("getGroup", null, id, groupIndex);

export const editGroup = (id: string, groupIndex: number, edit: GroupEdit): Promise<GroupEditResult> =>
  host("editGroup", id, groupIndex, edit);

export const getGroupFileChoices = (id: string, index: number): Promise<GroupFileChoices> =>
  host("getGroupFileChoices", id, index);

/** The host calls that add, move and delete an archive's groups. */
export const groupListHost = (id: string): ListHost => listHostOf(id, "Group");
