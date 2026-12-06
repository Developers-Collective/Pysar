// Filter and sort the host's player list, and note which players need a
// warning in it. Compare a player's heap with the largest heap that one of
// its sounds needs for files that no group loads.

import type { PlayerDetails, PlayerNeeds, PlayerPatch, PlayerRow } from "../../../shared/players";
import { archiveCache } from "../../core/workspace/archiveCaches";

/** The list's columns that a click on their heading sorts by. */
export type PlayerSortKey = "index" | "name" | "count" | "sounds";

/** The column the player list is sorted by, and which way. */
export interface PlayerSort {
  key: PlayerSortKey;
  direction: "asc" | "desc";
}

/** The host's order: by player ID. */
export const DEFAULT_PLAYER_SORT: PlayerSort = { key: "index", direction: "asc" };

/**
 * The Players view's state kept per archive while switching between tabs or
 * views: the selected player's ID, the filter text and the sort.
 */
export interface KeptPlayerView {
  selected: number | null;
  query: string;
  sort: PlayerSort;
}

export const kept = archiveCache<KeptPlayerView>();

/**
 * Send one undoable change of the picked player's settings. Resolves with
 * the refusal, or with null once the change is made. Pass quiet when the
 * caller shows the refusal itself, like beside a field.
 */
export type PlayerEdit = (patch: PlayerPatch, quiet?: boolean) => Promise<string | null>;

/**
 * The players whose label or name contains the query, ignoring case. A query
 * of digits like "4" or "#4" also matches the player with that ID. An empty
 * query matches every player.
 */
export function filterPlayers(rows: readonly PlayerRow[], query: string): PlayerRow[] {
  const words = query.trim().toLowerCase();
  if (!words) {
    return [...rows];
  }

  const id = /^#?\d+$/.test(words) ? Number(words.replace("#", "")) : null;
  const matches = (text: string | null) => Boolean(text?.toLowerCase().includes(words));

  return rows.filter(row => row.index === id || matches(row.label) || matches(row.name));
}

// Columns of amounts first sort from the most to the least. ID and name first
// sort from the start.
const MOST_FIRST: ReadonlySet<PlayerSortKey> = new Set(["count", "sounds"]);

/**
 * The sort after a click on a column's heading. The sorted column turns
 * around. Another column sorts from the start, or from the most for amounts.
 */
export function nextPlayerSort(current: PlayerSort, key: PlayerSortKey): PlayerSort {
  if (current.key === key) {
    return { key, direction: current.direction === "asc" ? "desc" : "asc" };
  }

  return { key, direction: MOST_FIRST.has(key) ? "desc" : "asc" };
}

const names = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/**
 * The players in a new array, sorted by one column. Name sorts by the label
 * that the list shows. Max sorts the players that store no limit last, in
 * both directions. Players with equal values stay in ID order.
 */
export function sortPlayers(rows: readonly PlayerRow[], sort: PlayerSort): PlayerRow[] {
  const sign = sort.direction === "asc" ? 1 : -1;

  return [...rows].sort((a, b) => comparePlayers(a, b, sort.key, sign) || a.index - b.index);
}

function comparePlayers(a: PlayerRow, b: PlayerRow, key: PlayerSortKey, sign: number): number {
  switch (key) {
    case "index":
      return sign * (a.index - b.index);
    case "name":
      return sign * names.compare(a.label, b.label);
    case "sounds":
      return sign * (a.soundCount - b.soundCount);
    case "count":
      return compareLimits(a.playableSoundCount, b.playableSoundCount, sign);
  }
}

function compareLimits(a: number | null, b: number | null, sign: number): number {
  if (a === null || b === null) {
    return Number(a === null) - Number(b === null);
  }

  return sign * (a - b);
}

/**
 * What a player's row warns about: a limit of 0 that keeps its sounds from
 * playing, DS sounds that lack the channels they need, or a warning of the
 * archive's checks.
 */
export type PlayerWarning = "zeroLimit" | "unplayable" | "warning";

/**
 * The details of the players that loaded at the newest edit revision, by
 * player ID. The list alone doesn't say what is wrong with most players.
 */
export interface KnownPlayers {
  revision: number;
  byPlayer: ReadonlyMap<number, PlayerDetails>;
}

export const NO_KNOWN_PLAYERS: KnownPlayers = { revision: -1, byPlayer: new Map() };

/**
 * Add one player's details to those known so far. Details of a newer
 * revision start over, since an edit can change any player. Details of an
 * older revision change nothing.
 */
export function knowPlayer(known: KnownPlayers, details: PlayerDetails): KnownPlayers {
  if (details.editRevision < known.revision) {
    return known;
  }

  const byPlayer = new Map(details.editRevision === known.revision ? known.byPlayer : []);
  byPlayer.set(details.index, details);

  return { revision: details.editRevision, byPlayer };
}

/**
 * The warning that a player's row shows, or null for none.
 *
 * A limit of 0 on a player with sounds warns from the row alone. The other
 * warnings show once the player's details are in known.
 */
export function playerRowWarning(row: PlayerRow, known: ReadonlyMap<number, PlayerDetails>): PlayerWarning | null {
  if (row.playableSoundCount === 0 && row.soundCount > 0) {
    return "zeroLimit";
  }

  const details = known.get(row.index);
  if (details?.needs && details.needs.unplayableCount > 0) {
    return "unplayable";
  }

  return details && details.warnings.length > 0 ? "warning" : null;
}

/** How a player's heap compares with what its sounds need of it. */
export interface HeapDemand {
  /**
   * "allGrouped" when groups load every file of the player's sounds, and
   * "short" when the heap is smaller than the largest need.
   */
  status: "allGrouped" | "fits" | "short";

  /** The share of the largest need that the heap covers, from 0 to 1. */
  ratio: number;
}

/**
 * Compare a heap size in bytes with the largest heap that one of the
 * player's sounds needs for files that no group loads.
 */
export function heapDemandState(heapSize: number, needs: Pick<PlayerNeeds, "heap">): HeapDemand {
  const needed = needs.heap.size;
  if (needed <= 0) {
    return { status: "allGrouped", ratio: 1 };
  }

  return { status: heapSize < needed ? "short" : "fits", ratio: Math.min(1, Math.max(0, heapSize / needed)) };
}
