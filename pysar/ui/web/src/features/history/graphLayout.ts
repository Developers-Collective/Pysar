// Lay out the version graph with one row per version, newest first. Each
// nonempty branch has a lane, main first. Each row draws its own part of the
// lines so rows can grow when opened to show their changes. A line runs down
// its version's lane and bends into its parent's lane in the parent's row.

import type { ArchiveVersion, Branches } from "../../../shared/sidebar";

export const UNSAVED = "unsaved";

/**
 * A line's part in a row. dashed marks the line from unsaved changes to the
 * version they start from.
 */
export interface LaneLine {
  lane: number;
  dashed: boolean;
}

/** A version row with the branch lines that cross it. */
export interface GraphRow {
  /** Version ID, or UNSAVED for the archive's unsaved changes. */
  id: string;

  /** The row's version, or null for the unsaved changes. */
  version: ArchiveVersion | null;
  lane: number;

  /** Branches whose newest version is this row, by name in creation order. */
  heads: string[];

  /**
   * Lines ending here: from their lane at the top to this row's lane at its
   * middle.
   */
  arriving: { from: number; dashed: boolean }[];

  /** Lines leaving the row's middle downward in this row's lane. */
  leaving: LaneLine[];

  /** Lines passing through this row from top to bottom. */
  passing: LaneLine[];

  /** Lines extending from this row to the next through the gap between them. */
  below: LaneLine[];
}

/** The version graph: its rows, the newest first, and how many lanes it has. */
export interface GraphLayout {
  rows: GraphRow[];
  lanes: number;

  /** Each branch's lane. Branches without versions of their own have none. */
  laneOf: Map<string, number>;
}

/** A line from a version's row down to its parent's row, by row index. */
interface GraphEdge {
  from: number;
  to: number;
  lane: number;
  dashed: boolean;
}

/**
 * Lay out an archive's versions and branches, the newest version first. Pass
 * unsaved when the archive has unsaved changes. Their row then comes first,
 * in the lane of the current branch's newest version.
 */
export function layoutGraph(versions: readonly ArchiveVersion[], branches: Branches, unsaved: boolean): GraphLayout {
  const ordered = [...versions].sort((a, b) => versionNumber(b.id) - versionNumber(a.id));
  const own = new Set(ordered.map(version => version.branch));
  const laneOf = new Map<string, number>();
  for (const branch of branches.branches) {
    if (own.has(branch.name)) {
      laneOf.set(branch.name, laneOf.size);
    }
  }

  const byId = new Map(ordered.map(version => [version.id, version]));
  const laneOfRow = new Map(ordered.map(version => [version.id, laneOf.get(version.branch) ?? 0]));
  const lane = (id: string): number => laneOfRow.get(id) ?? 0;

  // Unsaved changes lead, in the lane of the version they start from.
  const head = branches.branches.find(branch => branch.name === branches.current)?.head ?? null;
  const ids: string[] = [];
  if (unsaved && head) {
    ids.push(UNSAVED);
    laneOfRow.set(UNSAVED, lane(head));
  }

  for (const version of ordered) {
    ids.push(version.id);
  }

  const index = new Map(ids.map((id, at) => [id, at]));
  const edges: GraphEdge[] = [];
  for (const version of ordered) {
    const from = index.get(version.id);
    const to = version.parent === null ? undefined : index.get(version.parent);
    if (from !== undefined && to !== undefined) {
      edges.push({ from, to, lane: lane(version.id), dashed: false });
    }
  }

  const headAt = head === null ? undefined : index.get(head);
  if (ids[0] === UNSAVED && headAt !== undefined) {
    edges.push({ from: 0, to: headAt, lane: lane(UNSAVED), dashed: true });
  }

  const headsOf = new Map<string, string[]>();
  for (const branch of branches.branches) {
    const names = headsOf.get(branch.head);
    if (names) {
      names.push(branch.name);
    } else {
      headsOf.set(branch.head, [branch.name]);
    }
  }

  const rows = ids.map(
    (id, at): GraphRow => ({
      id,
      version: byId.get(id) ?? null,
      lane: lane(id),
      heads: id === UNSAVED ? [] : (headsOf.get(id) ?? []),
      arriving: edges.filter(edge => edge.to === at).map(edge => ({ from: edge.lane, dashed: edge.dashed })),
      leaving: unique(edges.filter(edge => edge.from === at)),
      passing: unique(edges.filter(edge => edge.from < at && at < edge.to)),
      below: unique(edges.filter(edge => edge.from <= at && at < edge.to)),
    }),
  );

  return { rows, lanes: Math.max(1, laneOf.size), laneOf };
}

/** Read the number in a version ID, like 12 for "v12". */
function versionNumber(id: string): number {
  return Number(id.slice(1)) || 0;
}

/** Merge lines into one per lane. A solid line wins over a dashed one. */
function unique(lines: readonly LaneLine[]): LaneLine[] {
  const lanes = new Map<number, boolean>();
  for (const line of lines) {
    lanes.set(line.lane, (lanes.get(line.lane) ?? true) && line.dashed);
  }

  return [...lanes].map(([lane, dashed]) => ({ lane, dashed }));
}
