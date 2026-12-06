import { useState } from "react";
import { NO_ROWS, type RowSelection } from "../../ui/itemViews/rowSelection";
import type { GroupTab } from "./groupsModel";

interface Kept {
  key: string;
  files: RowSelection;
  loads: RowSelection;
}

/** The selected files and load entries of the group on the stage. */
export interface EntrySelection {
  files: RowSelection;
  loads: RowSelection;

  /**
   * Whether the user selected in the tables since clear() was last called.
   * The toolbar's buttons then act on the tables' rows and not on the group,
   * also after an edit left no row selected.
   */
  active: boolean;

  /**
   * Select rows of one table. Pass at to select in the details of a later
   * edit revision, like the one that an edit just answered with.
   */
  select(tab: GroupTab, selection: RowSelection, at?: number): void;

  /** Select nothing and hand the toolbar back to the group. */
  clear(): void;
}

/**
 * Keep the stage's selection for one group's details at one edit revision.
 *
 * A selection names its rows by their entry indexes, and any edit of the
 * archive may move those. Another group, or details of another revision,
 * start with nothing selected. Pass null for both while no group shows.
 */
export function useEntrySelection(group: number | null, revision: number | null): EntrySelection {
  const none = (at: number | null): Kept => ({ key: `${group}/${at}`, files: NO_ROWS, loads: NO_ROWS });
  const [kept, setKept] = useState(() => none(revision));
  const [activeIn, setActiveIn] = useState<number | null>(null);
  const current = kept.key === `${group}/${revision}` ? kept : none(revision);

  return {
    files: current.files,
    loads: current.loads,
    active: group !== null && activeIn === group,
    select: (tab, selection, at = revision ?? undefined) => {
      const fresh = none(at ?? null);
      setKept(was => ({ ...(was.key === fresh.key ? was : fresh), [tab]: selection }));
      setActiveIn(group);
    },
    clear: () => {
      setKept(none(revision));
      setActiveIn(null);
    },
  };
}
