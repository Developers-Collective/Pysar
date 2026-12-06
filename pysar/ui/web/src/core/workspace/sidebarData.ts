import { useCallback, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import type { ArchiveProblems, EditHistory } from "../../../shared/sidebar";
import { LiveQuery, type LiveSnapshot } from "../liveQuery";
import {
  getHistory,
  getProblems,
  onArchiveChange,
  onArchiveStateChange,
  onProblemsChanged,
  onSoundRowsChanged,
} from "./archiveHost";

type Kind = "history" | "problems";

// Changes in these state fields invalidate the corresponding query.
const STATE_KEYS: Record<Kind, (document: ArchiveDocument) => string> = {
  history: document => `${document.editRevision}/${document.dirty}`,
  problems: document => `${document.editRevision}/${document.externalFiles.missing}/${document.summary.sound_count}`,
};

type QueryUpdates = Pick<LiveQuery<unknown>, "refresh" | "retain">;

/**
 * Return the onActive callback for a query. It adds the host listeners when
 * the query gets its first subscriber and removes them when the last one
 * leaves.
 */
function listening(kind: Kind, query: () => QueryUpdates): (active: boolean) => void {
  let stop: (() => void) | null = null;

  return active => {
    stop?.();
    stop = null;
    if (!active) {
      return;
    }

    const refresh = (change: { id: string }) => query().refresh(change.id);

    // The first state of an archive only records its key. The query's first
    // subscriber has asked the host already.
    const seen = new Map<string, string>();
    const stops = [
      onArchiveStateChange(state => {
        for (const document of state.documents) {
          const key = STATE_KEYS[kind](document);
          const before = seen.get(document.id);
          seen.set(document.id, key);
          if (before !== undefined && before !== key) {
            query().refresh(document.id);
          }
        }

        query().retain(state.documents.map(document => document.id));
      }),
      onArchiveChange(refresh),
      onSoundRowsChanged(refresh),
    ];
    if (kind === "problems") {
      stops.push(onProblemsChanged(refresh));
    }

    stop = () => stops.forEach(each => each());
  };
}

export const historyQuery: LiveQuery<EditHistory | null> = new LiveQuery(
  id => getHistory(id),
  8,
  listening("history", () => historyQuery),
);

export const problemsQuery: LiveQuery<ArchiveProblems | null> = new LiveQuery(
  id => getProblems(id),
  8,
  listening("problems", () => problemsQuery),
);

const NONE: LiveSnapshot<never> = Object.freeze({ value: undefined, error: null, loading: false });

/**
 * Return the snapshot of query for one archive. The component renders again
 * when the snapshot changes. A null id gives an empty snapshot.
 */
export function useLive<T>(query: LiveQuery<T>, id: string | null): LiveSnapshot<T> {
  // Keep the subscription stable per archive to avoid refetching every render.
  const subscribe = useCallback((listener: () => void) => (id ? query.subscribe(id, listener) : () => {}), [query, id]);
  const snapshot = () => (id ? query.snapshot(id) : NONE);

  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Return an archive's edit history. A null id gives an empty snapshot. */
export const useHistory = (id: string | null): LiveSnapshot<EditHistory | null> => useLive(historyQuery, id);

/** Return an archive's check results. A null id gives an empty snapshot. */
export const useProblems = (id: string | null): LiveSnapshot<ArchiveProblems | null> => useLive(problemsQuery, id);

/**
 * Return the nav badge's count of errors and warnings. Information-only
 * findings stay in the Problems view without counting.
 *
 * The count is null until the host's check completes, unless the check has
 * already found a problem.
 */
export function problemCount(answer: ArchiveProblems | null | undefined): number | null {
  if (!answer) {
    return null;
  }

  const count = answer.problems.filter(problem => problem.severity !== "info").length;
  if (!answer.complete && count === 0) {
    return null;
  }

  return count;
}

/**
 * Return an archive's count of errors and warnings for its nav badge. The
 * count updates as checks finish and is null while unknown.
 */
export function useProblemCount(archiveId: string | null): number | null {
  return problemCount(useProblems(archiveId).value);
}
