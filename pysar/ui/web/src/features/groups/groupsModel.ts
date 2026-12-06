// Filter and sort the host's group list, and note which groups need a
// warning. Split a group's bytes into the kinds of data its files hold for the
// breakdown bar.

import type {
  GroupDetails,
  GroupEdit,
  GroupFileChoice,
  GroupFileKind,
  GroupFileRow,
  GroupRow,
} from "../../../shared/groups";
import { soundLabel } from "../../core/wording/words";
import { archiveCache } from "../../core/workspace/archiveCaches";
import { FILE_KINDS } from "../../ui/itemViews/listDetailModel";

/** Match addable archive files by name, displayed kind or ID like "#12". */
export function filterFileChoices(files: readonly GroupFileChoice[], query: string): GroupFileChoice[] {
  const text = query.trim().toLocaleLowerCase();
  return files.filter(file => {
    const words = `${soundLabel(file.id, file.name)} ${FILE_KINDS[file.kind]}`;

    return words.toLocaleLowerCase().includes(text);
  });
}

/** The list's columns that a click on their heading sorts by. */
export type GroupSortKey = "index" | "name" | "size" | "files" | "sounds";

/** The column the group list is sorted by, and which way. */
export interface GroupSort {
  key: GroupSortKey;
  direction: "asc" | "desc";
}

/** The host's order: by group ID. */
export const DEFAULT_GROUP_SORT: GroupSort = { key: "index", direction: "asc" };

/** The stage's table under the picked group: files or load entries. */
export type GroupTab = "files" | "loads";

/**
 * The Groups view's state kept per archive while switching between tabs or
 * views: the filter text, the sort, the selected group's ID and the stage's
 * table.
 */
export interface KeptGroupView {
  query: string;
  sort: GroupSort;
  selected: number | null;
  tab: GroupTab;
}

export const kept = archiveCache<KeptGroupView>();

/** Apply Omit to each member of a union. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A group edit as the view asks for it. The view adds the revision it saw. */
export type GroupChange = DistributiveOmit<GroupEdit, "revision">;

/**
 * The groups whose label or name contains the query, ignoring case. A query
 * of digits like "4" or "#4" also matches the group with that ID. An empty
 * query matches every group.
 */
export function filterGroups(groups: readonly GroupRow[], query: string): GroupRow[] {
  const words = query.trim().toLowerCase();
  if (!words) {
    return [...groups];
  }

  const id = /^#?\d+$/.test(words) ? Number(words.replace("#", "")) : null;
  const matches = (text: string | null) => Boolean(text?.toLowerCase().includes(words));

  return groups.filter(group => group.index === id || matches(group.label) || matches(group.name));
}

// Columns of amounts first sort from the most to the least, so the largest
// groups come first. ID and name first sort from the start.
const MOST_FIRST: ReadonlySet<GroupSortKey> = new Set(["size", "files", "sounds"]);

/**
 * The sort after a click on a column's heading. The sorted column turns
 * around. Another column sorts from the start, or from the most for amounts.
 */
export function nextGroupSort(current: GroupSort, key: GroupSortKey): GroupSort {
  if (current.key === key) {
    return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  }

  return { key, direction: MOST_FIRST.has(key) ? "desc" : "asc" };
}

const SORT_VALUES: Record<GroupSortKey, (group: GroupRow) => string | number> = {
  index: group => group.index,
  name: group => group.label,
  size: group => group.size,
  files: group => group.fileCount,
  sounds: group => group.soundCount,
};

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * The groups in a new array, sorted by one column. Name sorts by the label
 * the list shows. Groups with equal values stay in ID order either way.
 */
export function sortGroups(rows: readonly GroupRow[], sort: GroupSort): GroupRow[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const value = SORT_VALUES[sort.key];

  return [...rows].sort((a, b) => sign * compareValues(value(a), value(b)) || a.index - b.index);
}

function compareValues(a: string | number, b: string | number): number {
  if (typeof a === "string" && typeof b === "string") {
    return names.compare(a, b);
  }

  return Number(a) - Number(b);
}

/** A kind of data in a group's breakdown bar. */
export type BreakdownCategory = "waves" | "banks" | "sequences" | "streams" | "other";

/** The bytes of one kind of data in a group. */
export interface BreakdownSegment {
  category: BreakdownCategory;
  bytes: number;

  /** Percent of all the group's file bytes, from 0 to 100. */
  share: number;
}

const CATEGORY_OF: Record<GroupFileKind, BreakdownCategory> = {
  sequence: "sequences",
  sequenceArchive: "sequences",
  bank: "banks",
  waveArchive: "waves",
  waveSoundData: "waves",
  waves: "waves",
  streamPrefetch: "streams",
  stream: "streams",
  group: "other",
  other: "other",
};

/** The order of the breakdown's segments, and of its legend. */
export const BREAKDOWN_ORDER: readonly BreakdownCategory[] = ["waves", "banks", "sequences", "streams", "other"];

/**
 * Split a group's file bytes by the kind of data they hold.
 *
 * A Wii file can store waves with it, like a bank's. Those bytes count as
 * waves and the rest of the file as its own kind. Kinds without bytes are left
 * out, and the segments keep the order of BREAKDOWN_ORDER.
 */
export function groupBreakdown(files: readonly GroupFileRow[]): { total: number; segments: BreakdownSegment[] } {
  const bytes: Record<BreakdownCategory, number> = { waves: 0, banks: 0, sequences: 0, streams: 0, other: 0 };
  for (const file of files) {
    const size = Math.max(0, file.size);
    const waves = Math.min(size, Math.max(0, file.waves ?? 0));
    bytes.waves += waves;
    bytes[CATEGORY_OF[file.kind] ?? "other"] += size - waves;
  }

  const total = BREAKDOWN_ORDER.reduce((sum, category) => sum + bytes[category], 0);
  const segments = BREAKDOWN_ORDER.filter(category => bytes[category] > 0).map(category => ({
    category,
    bytes: bytes[category],
    share: (bytes[category] * 100) / total,
  }));

  return { total, segments };
}

/** The archive lists the group without storing its file. */
export type GroupWarning = "notStored";

/** The warning a group's row shows by its details, or null for none. */
export function groupWarning(details: Pick<GroupDetails, "stored">): GroupWarning | null {
  if (!details.stored) {
    return "notStored";
  }

  return null;
}

/**
 * The warnings of the groups whose details loaded, by group ID. The group list
 * alone doesn't say what is wrong with a group, so a group shows its warning
 * once its details have loaded.
 */
export interface KnownWarnings {
  /** The archive's edit revision that the warnings were read at. */
  revision: number;
  byGroup: ReadonlyMap<number, GroupWarning>;
}

export const NO_WARNINGS: KnownWarnings = { revision: -1, byGroup: new Map() };

/**
 * Add what one group's details say to the warnings known so far. Details of a
 * newer revision start over, since an edit can change any group. Details of an
 * older revision change nothing.
 */
export function knowWarnings(known: KnownWarnings, details: GroupDetails): KnownWarnings {
  if (details.editRevision < known.revision) {
    return known;
  }

  const byGroup = new Map(details.editRevision === known.revision ? known.byGroup : []);
  const warning = groupWarning(details);
  if (warning) {
    byGroup.set(details.index, warning);
  } else {
    byGroup.delete(details.index);
  }

  return { revision: details.editRevision, byGroup };
}
