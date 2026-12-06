// The Players view's own state for one archive: the selected player, the
// filter text and the sort. The archive keeps it while the user switches tabs
// and views.

import { useEffect, useState } from "react";
import { DEFAULT_PLAYER_SORT, kept, nextPlayerSort, type PlayerSort, type PlayerSortKey } from "./playersModel";

/** The Players view's state and the ways to change it. */
export interface PlayerView {
  /** The ID of the player the user picked last, or null before any pick. */
  selected: number | null;
  query: string;
  sort: PlayerSort;
  select(index: number): void;
  setQuery(query: string): void;

  /** Sort by a column, or turn the sort around if it sorts by it already. */
  sortBy(key: PlayerSortKey): void;
}

/** Hold the Players view's state, starting from what the archive kept. */
export function usePlayerView(archiveId: string): PlayerView {
  const [remembered] = useState(() => kept.get(archiveId));
  const [selected, select] = useState<number | null>(remembered?.selected ?? null);
  const [query, setQuery] = useState(remembered?.query ?? "");
  const [sort, setSort] = useState<PlayerSort>(remembered?.sort ?? DEFAULT_PLAYER_SORT);

  useEffect(() => {
    kept.set(archiveId, { selected, query, sort });
  }, [archiveId, selected, query, sort]);

  return {
    selected,
    query,
    sort,
    select,
    setQuery,
    sortBy: key => setSort(current => nextPlayerSort(current, key)),
  };
}
