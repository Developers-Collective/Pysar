import { useEffect, useState } from "react";
import { ALL_KINDS } from "../search/soundSearch";
import { getSoundPage } from "./archiveHost";

/** A search's hits in one archive of the tab, with the first few names. */
export interface GroupMatch {
  total: number;
  names: string[];
}

// How many names to show for an archive with hits.
const NAMES = 3;

// How long to wait while typing before searching, like the sound list does.
const DELAY_MS = 150;

// The host search accepts at most this many characters.
const QUERY_LIMIT = 512;

/**
 * Return the active search's hits in each archive sharing the tab, by id.
 *
 * Return null without a search or when the tab has one archive. A missing map
 * entry means that archive's search is pending or failed.
 */
export function useGroupMatches(
  members: readonly { id: string; editRevision: number }[],
  query: string,
  types: number,
): ReadonlyMap<string, GroupMatch> | null {
  const [matches, setMatches] = useState<ReadonlyMap<string, GroupMatch> | null>(null);

  const search = query.trim().slice(0, QUERY_LIMIT);
  const searching = members.length > 1 && (search !== "" || types !== ALL_KINDS);
  const ids = members.map(member => member.id).join("\n");

  // Membership alone misses edits that change a group's search results.
  const revisions = members.map(member => member.editRevision).join(",");

  // Debounce typing and ignore replies for the previous query or membership.
  // Depend on member values so a new array alone does not restart the timer.
  useEffect(() => {
    if (!searching) {
      setMatches(null);
      return;
    }

    let current = true;
    const timer = window.setTimeout(() => {
      const requests = ids.split("\n").map(id => groupMatch(id, search, types));
      void Promise.all(requests).then(found => {
        if (current) {
          setMatches(new Map(found.filter(each => each !== null)));
        }
      });
    }, DELAY_MS);

    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [searching, ids, revisions, search, types]);

  return searching ? matches : null;
}

/** Fetch one archive's hits. Return null when its search fails. */
async function groupMatch(id: string, search: string, types: number): Promise<readonly [string, GroupMatch] | null> {
  try {
    const page = await getSoundPage(id, 0, NAMES, search, types);
    if (!page) {
      return null;
    }

    return [id, { total: page.total, names: page.rows.map(row => row.name) }];
  } catch {
    return null;
  }
}
