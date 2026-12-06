import { useRef, useState } from "react";
import type { SoundPage, SoundRow } from "../../../shared/archives";
import { useHostFetch } from "../../core/useHostFetch";
import { getSoundsOutside } from "./groupsHost";

// How many sounds one request to the host asks for.
const PAGE = 50;

// How long in ms the text has to stay the same before the search runs.
const SEARCH_DELAY = 120;

/** The sounds that match a search, as far as they are loaded. */
export interface SoundMatches {
  /** The loaded matches in ID order. undefined until the first answer. */
  rows: readonly SoundRow[] | undefined;

  /** Whether the rows answer an earlier text while the search runs. */
  searching: boolean;
  error: string | null;

  /** Load the next matches after the loaded ones, if there are more. */
  loadMore(): void;
}

interface Extra {
  /** The search's first page that these rows continue. */
  of: SoundPage;
  rows: SoundRow[];
}

/**
 * Search the sounds that a group could still load, by name or ID.
 *
 * group is the group's index. The sounds that it loads already never match.
 * The first matches load when text settles. Call loadMore() to load the next
 * ones, like when a list of them is scrolled to its end. A new text or a new
 * editRevision starts over.
 */
export function useSoundMatches(archiveId: string, editRevision: number, group: number, text: string): SoundMatches {
  const query = text.trim();
  const first = useHostFetch(
    `${archiveId}/${group}/${query}`,
    String(editRevision),
    () => getSoundsOutside(archiveId, group, 0, PAGE, query),
    { settle: SEARCH_DELAY },
  );

  // The later pages hang on the first page's object. A new search answers
  // with a new object, and the pages of the search before drop out.
  const [extra, setExtra] = useState<Extra | null>(null);

  // The search and the offset last asked for. A scroll can ask again before
  // the answer shows, and must not load the same sounds twice.
  const asked = useRef<{ of: SoundPage; offset: number } | null>(null);
  const page = first.value ?? undefined;
  const more = page && extra?.of === page ? extra.rows : [];
  const rows = page ? [...page.rows, ...more] : undefined;

  async function loadMore(): Promise<void> {
    if (!page || !rows || rows.length >= page.total) {
      return;
    }

    const offset = rows.length;
    if (asked.current?.of === page && asked.current.offset >= offset) {
      return;
    }

    asked.current = { of: page, offset };
    const next = await getSoundsOutside(archiveId, group, offset, PAGE, query).catch(() => null);
    if (!next) {
      // The call failed or the host dropped it. The next scroll asks again.
      asked.current = null;

      return;
    }

    if (next.rows.length) {
      setExtra({ of: page, rows: [...more, ...next.rows] });
    }
  }

  return {
    rows,
    searching: first.stale || first.loading,
    error: first.error,
    loadMore: () => void loadMore(),
  };
}
