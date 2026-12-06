// The Groups view's own state for one archive: the filter text, the sort, the
// selected group and the stage's table. The archive keeps it while the user
// switches tabs and views.

import { useEffect, useState } from "react";
import {
  DEFAULT_GROUP_SORT,
  type GroupSort,
  type GroupSortKey,
  type GroupTab,
  kept,
  nextGroupSort,
} from "./groupsModel";

/** The Groups view's state and the ways to change it. */
export interface GroupView {
  query: string;
  sort: GroupSort;

  /** The ID of the group the user picked last, or null before any pick. */
  selected: number | null;
  tab: GroupTab;
  setQuery(query: string): void;

  /** Sort by a column, or turn the sort around if it sorts by it already. */
  sortBy(key: GroupSortKey): void;
  select(index: number): void;
  setTab(tab: GroupTab): void;
}

/** Hold the Groups view's state, starting from what the archive kept. */
export function useGroupView(archiveId: string): GroupView {
  const [remembered] = useState(() => kept.get(archiveId));
  const [query, setQuery] = useState(remembered?.query ?? "");
  const [sort, setSort] = useState<GroupSort>(remembered?.sort ?? DEFAULT_GROUP_SORT);
  const [selected, select] = useState<number | null>(remembered?.selected ?? null);
  const [tab, setTab] = useState<GroupTab>(remembered?.tab ?? "files");

  useEffect(() => {
    kept.set(archiveId, { query, sort, selected, tab });
  }, [archiveId, query, sort, selected, tab]);

  return {
    query,
    sort,
    selected,
    tab,
    setQuery,
    sortBy: key => setSort(current => nextGroupSort(current, key)),
    select,
    setTab,
  };
}
