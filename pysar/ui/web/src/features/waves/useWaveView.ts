// The Waves view's own state for one archive: the scope, the sort and the
// selected wave. The archive keeps it while the user switches tabs and
// views.

import { useEffect, useState } from "react";
import { DEFAULT_WAVE_SORT, kept, nextWaveSort, type WaveScope, type WaveSort, type WaveSortKey } from "./wavesModel";

/** The Waves view's state and the ways to change it. */
export interface WaveView {
  scope: WaveScope;
  sort: WaveSort;

  /** The selected wave's key, or null with no wave selected. */
  selected: string | null;
  setScope(scope: WaveScope): void;

  /** Sort by a column, or turn the sort around if it sorts by it already. */
  sortBy(key: WaveSortKey): void;
  select(key: string | null): void;
}

/** Hold the Waves view's state, starting from what the archive kept. */
export function useWaveView(archiveId: string): WaveView {
  const [remembered] = useState(() => kept.get(archiveId));
  const [scope, setScope] = useState<WaveScope>(remembered?.scope ?? 0);
  const [sort, setSort] = useState<WaveSort>(remembered?.sort ?? DEFAULT_WAVE_SORT);
  const [selected, select] = useState<string | null>(remembered?.selected ?? null);

  useEffect(() => {
    const before = kept.get(archiveId);
    kept.set(archiveId, { scope, sort, selected, scrollTop: before?.scrollTop ?? 0 });
  }, [archiveId, scope, sort, selected]);

  return {
    scope,
    sort,
    selected,
    setScope,
    sortBy: key => setSort(current => nextWaveSort(current, key)),
    select,
  };
}
