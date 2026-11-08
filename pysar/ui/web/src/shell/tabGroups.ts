import { moveItem } from "./tabOrder";

// The archives of one ROM share a tab (ArchiveDocument.group). The strip shows one tab per
// group. It stands for the archive the tab shows. The header's ArchiveSwitcher switches between
// the archives. Tabs come from the host with each group's archives next to each other.

interface Grouped {
  id: string;
  group?: string;
  shown?: boolean;
  dirty: boolean;
  sequenceDraftCount?: number;
}

const groupOf = (tab: Grouped) => tab.group ?? tab.id;

/** The tabs split into groups, in order */
export function tabGroups<T extends Grouped>(tabs: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const tab of tabs) {
    const group = groups.get(groupOf(tab));
    if (group) group.push(tab);
    else groups.set(groupOf(tab), [tab]);
  }
  return [...groups.values()];
}

/** The archives sharing a tab with id, the one with id included. Empty if id isn't open. */
export function groupMembers<T extends Grouped>(tabs: readonly T[], id: string | null): T[] {
  const tab = tabs.find(each => each.id === id);
  return tab ? tabs.filter(each => groupOf(each) === groupOf(tab)) : [];
}

/** One tab per group for the strip: the archive the tab shows, edited if any of them is */
export function stripTabs<T extends Grouped>(tabs: readonly T[], activeId: string | null): T[] {
  return tabGroups(tabs).map(group => {
    const shown = group.find(tab => tab.id === activeId) ?? group.find(tab => tab.shown) ?? group[0]!;
    if (group.length === 1) return shown;
    const drafts = group.reduce((sum, tab) => sum + (tab.sequenceDraftCount ?? 0), 0);
    return { ...shown, dirty: group.some(tab => tab.dirty), sequenceDraftCount: drafts };
  });
}

/** The tabs with id's group moved to index among the groups, like the host's move */
export function moveGroup<T extends Grouped>(tabs: readonly T[], id: string, index: number): T[] {
  const groups = tabGroups(tabs);
  const from = groups.findIndex(group => group.some(tab => tab.id === id));
  return from < 0 ? [...tabs] : moveItem(groups, from, index).flat();
}

/** The index of id's group among the groups, or -1 */
export function groupIndex(tabs: readonly Grouped[], id: string): number {
  return tabGroups(tabs).findIndex(group => group.some(tab => tab.id === id));
}
