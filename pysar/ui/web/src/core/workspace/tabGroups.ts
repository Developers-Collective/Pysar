import { moveItem } from "./tabOrder";

interface Grouped {
  id: string;
  group?: string;
  shown?: boolean;
  dirty: boolean;
  sequenceDraftCount?: number;
}

const groupOf = (tab: Grouped): string => tab.group ?? tab.id;

/** Group tabs in the order their groups first appear. */
export function tabGroups<T extends Grouped>(tabs: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const tab of tabs) {
    const group = groups.get(groupOf(tab));
    if (group) {
      group.push(tab);
    } else {
      groups.set(groupOf(tab), [tab]);
    }
  }

  return [...groups.values()];
}

/**
 * Return archives sharing a tab with id, including that archive. Return an
 * empty list when id is not open.
 */
export function groupMembers<T extends Grouped>(tabs: readonly T[], id: string | null): T[] {
  const tab = tabs.find(each => each.id === id);
  if (!tab) {
    return [];
  }

  return tabs.filter(each => groupOf(each) === groupOf(tab));
}

/**
 * Return one tab per group for the strip. Each is the archive that the tab
 * shows: the active one or else the one shown last. A group without either
 * shows its first archive. The tab has unsaved changes if any archive of its
 * group has.
 */
export function stripTabs<T extends Grouped>(tabs: readonly T[], activeId: string | null): T[] {
  return tabGroups(tabs).map(group => {
    const shown = group.find(tab => tab.id === activeId) ?? group.find(tab => tab.shown) ?? group[0]!;
    if (group.length === 1) {
      return shown;
    }

    let drafts = 0;
    for (const tab of group) {
      drafts += tab.sequenceDraftCount ?? 0;
    }

    return { ...shown, dirty: group.some(tab => tab.dirty), sequenceDraftCount: drafts };
  });
}

/** Move the group containing id to index among groups and return the tabs. */
export function moveGroup<T extends Grouped>(tabs: readonly T[], id: string, index: number): T[] {
  const groups = tabGroups(tabs);
  const from = groups.findIndex(group => group.some(tab => tab.id === id));
  if (from < 0) {
    return [...tabs];
  }

  return moveItem(groups, from, index).flat();
}

/** Return the index of the group containing id, or -1 if id is not open. */
export function groupIndex(tabs: readonly Grouped[], id: string): number {
  return tabGroups(tabs).findIndex(group => group.some(tab => tab.id === id));
}
