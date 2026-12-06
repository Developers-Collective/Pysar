// Filter names fetched from the host and retained until the archive changes.
// The shared archive cache releases entries when their tabs close.

import type { SoundFilters } from "../../../shared/archives";
import { archiveCache } from "../../core/workspace/archiveCaches";
import { getSoundFilters } from "../../core/workspace/archiveHost";

/** Filter names and their pending request for one archive revision. */
export interface Known {
  revision: number;

  /** Undefined until the host answers. */
  filters?: SoundFilters;
  asked: Promise<void>;
}

export const known = archiveCache<Known>();

/** Reuse or fetch filter names for this archive revision. */
export function namesOf(id: string, revision: number): Known {
  const kept = known.get(id);
  if (kept?.revision === revision) {
    return kept;
  }

  const entry: Known = { revision, asked: Promise.resolve() };
  entry.asked = getSoundFilters(id).then(
    found => {
      entry.filters = found;
    },
    () => {
      // Forget the failed request so the next call asks again, unless a newer
      // revision has replaced it already.
      if (known.get(id) === entry) {
        known.delete(id);
      }
    },
  );

  known.set(id, entry);
  return entry;
}
