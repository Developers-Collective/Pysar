import { useEffect, useState } from "react";

/** A search's hits in one archive of the tab, with the first few names */
export interface GroupMatch { total: number; names: string[] }

// How many names to show for an archive with hits
const NAMES = 3;
// Waits like the sound list does before searching while typing
const DELAY_MS = 150;

/** The active search's hits in each archive sharing the tab, by id.

    null without a search or when the tab has one archive. An archive missing from the map is
    still being searched or its search failed. */
export function useGroupMatches(members: readonly { id: string; editRevision: number }[], query: string, types: number)
  : ReadonlyMap<string, GroupMatch> | null {
  const search = query.trim().slice(0, 512);
  const searching = members.length > 1 && (search !== "" || types !== 7);
  const ids = members.map(member => member.id).join("\n");
  // Searched again after an edit in any of them
  const revisions = members.map(member => member.editRevision).join(",");
  const [matches, setMatches] = useState<ReadonlyMap<string, GroupMatch> | null>(null);

  useEffect(() => {
    if (!searching) {
      setMatches(null);
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      void Promise.all(ids.split("\n").map(id => window.desktop.getSoundPage(id, 0, NAMES, search, types).then(
        page => page ? [id, { total: page.total, names: page.rows.map(row => row.name) }] as const : null,
        () => null,
      ))).then(found => {
        if (current) setMatches(new Map(found.filter(each => each !== null)));
      });
    }, DELAY_MS);
    return () => { current = false; window.clearTimeout(timer); };
  }, [searching, ids, revisions, search, types]);

  return searching ? matches : null;
}
