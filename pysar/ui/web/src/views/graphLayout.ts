import type { ArchiveVersion, Branches } from "../../shared/sidebar";

// The version graph's layout (VersionGraph.tsx): one row per version, the newest first, and one lane per branch with
// versions of its own, main first. Each row draws its own part of the lines, so rows can grow, like when one opens to
// its changes. A line runs down its version's lane and bends into its parent's lane in the parent's row.

export const UNSAVED = "unsaved";

/** A line's part in a row. dashed for the line from unsaved changes to the version they start from. */
export interface LaneLine { lane: number; dashed: boolean }

export interface GraphRow {
  /** The version's id, or UNSAVED for the archive's unsaved changes */
  id: string;
  lane: number;
  /** Branches whose newest version this is, in the order they were made */
  heads: string[];
  /** Lines ending here: from their lane at the top to this row's lane at its middle */
  arriving: { from: number; dashed: boolean }[];
  /** Lines leaving here, down from the middle in this row's lane */
  leaving: LaneLine[];
  /** Lines passing by, top to bottom */
  passing: LaneLine[];
  /** Lines crossing to the next row, for what shows between the rows */
  below: LaneLine[];
}

export interface GraphLayout {
  rows: GraphRow[];
  lanes: number;
  /** Each branch's lane. Branches without versions of their own have none. */
  laneOf: Map<string, number>;
}

/** Lays out versions (the newest first, as getVersions lists them) and their branches.

    With unsaved, a row for the unsaved changes leads, on the lane of the current branch's newest version. */
export function layoutGraph(versions: readonly ArchiveVersion[], branches: Branches, unsaved: boolean): GraphLayout {
  const ordered = [...versions].sort((a, b) => number(b.id) - number(a.id));
  const own = new Set(ordered.map(version => version.branch));
  const laneOf = new Map<string, number>();
  for (const branch of branches.branches) if (own.has(branch.name)) laneOf.set(branch.name, laneOf.size);
  const laneOfVersion = new Map(ordered.map(version => [version.id, laneOf.get(version.branch) ?? 0]));

  const head = branches.branches.find(branch => branch.name === branches.current)?.head ?? null;
  const ids = [...(unsaved && head ? [UNSAVED] : []), ...ordered.map(version => version.id)];
  const index = new Map(ids.map((id, at) => [id, at]));
  const lane = (id: string) => id === UNSAVED ? laneOfVersion.get(head!) ?? 0 : laneOfVersion.get(id) ?? 0;

  const edges: { from: number; to: number; lane: number; dashed: boolean }[] = [];
  for (const version of ordered) {
    const parent = version.parent !== null ? index.get(version.parent) : undefined;
    if (parent !== undefined) edges.push({ from: index.get(version.id)!, to: parent, lane: lane(version.id), dashed: false });
  }
  if (ids[0] === UNSAVED && index.has(head!)) edges.push({ from: 0, to: index.get(head!)!, lane: lane(head!), dashed: true });

  const headsOf = new Map<string, string[]>();
  for (const branch of branches.branches) headsOf.set(branch.head, [...(headsOf.get(branch.head) ?? []), branch.name]);

  const rows = ids.map((id, at): GraphRow => ({
    id,
    lane: lane(id),
    heads: id === UNSAVED ? [] : headsOf.get(id) ?? [],
    arriving: edges.filter(edge => edge.to === at).map(edge => ({ from: edge.lane, dashed: edge.dashed })),
    leaving: unique(edges.filter(edge => edge.from === at)),
    passing: unique(edges.filter(edge => edge.from < at && at < edge.to)),
    below: unique(edges.filter(edge => edge.from <= at && at < edge.to)),
  }));
  return { rows, lanes: Math.max(1, laneOf.size), laneOf };
}

function number(id: string): number {
  return Number(id.slice(1)) || 0;
}

/** One line per lane. A solid line wins over a dashed one. */
function unique(edges: readonly { lane: number; dashed: boolean }[]): LaneLine[] {
  const lanes = new Map<number, boolean>();
  for (const edge of edges) lanes.set(edge.lane, (lanes.get(edge.lane) ?? true) && edge.dashed);
  return [...lanes].map(([lane, dashed]) => ({ lane, dashed }));
}
