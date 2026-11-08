// Window-wide history and problems queries (liveQuery.ts) for the History and Problems views
// and the nav badges.
//
// Both refetch an archive on onArchiveChange and onSoundRowsChanged. History also refetches when
// a save flips dirty in the archive state. Problems also refetches on onProblemsChanged and when
// streams.missing changes. The host listeners only run while something subscribes.
import { useCallback, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import type { ArchiveProblems, EditHistory } from "../../shared/sidebar";
import { LiveQuery, type LiveSnapshot } from "./liveQuery";
import { problemCount } from "./problemsModel";

type Kind = "history" | "problems";

/** The archive state fields whose change triggers a refetch */
const STATE_KEYS: Record<Kind, (document: ArchiveDocument) => string> = {
  history: document => `${document.editRevision}/${document.dirty}`,
  problems: document => `${document.editRevision}/${document.streams.missing}/${document.summary.sound_count}`,
};

function listening(kind: Kind, query: () => LiveQuery<unknown>): (active: boolean) => void {
  let stop: (() => void) | null = null;
  return active => {
    stop?.();
    stop = null;
    if (!active) return;
    const desktop = window.desktop;
    const refresh = (change: { id: string }) => query().refresh(change.id);
    const seen = new Map<string, string>();
    const stops = [
      desktop.onArchiveStateChange(state => {
        for (const document of state.documents) {
          const key = STATE_KEYS[kind](document);
          const before = seen.get(document.id);
          seen.set(document.id, key);
          if (before !== undefined && before !== key) query().refresh(document.id);
        }
        query().retain(state.documents.map(document => document.id));
      }),
      desktop.onArchiveChange(refresh),
      desktop.onSoundRowsChanged(refresh),
    ];
    if (kind === "problems") stops.push(desktop.onProblemsChanged(refresh));
    stop = () => stops.forEach(each => each());
  };
}

export const historyQuery: LiveQuery<EditHistory | null> = new LiveQuery(id => window.desktop.getHistory(id), 8,
  listening("history", () => historyQuery as LiveQuery<unknown>));
export const problemsQuery: LiveQuery<ArchiveProblems | null> = new LiveQuery(id => window.desktop.getProblems(id), 8,
  listening("problems", () => problemsQuery as LiveQuery<unknown>));

const NONE: LiveSnapshot<never> = Object.freeze({ value: undefined, error: null, loading: false });

/** Subscribes to one archive's entry. A null id gives an empty snapshot. */
export function useLive<T>(query: LiveQuery<T>, id: string | null): LiveSnapshot<T> {
  // Keep this stable per archive. A new function each render would resubscribe and refetch.
  const subscribe = useCallback((listener: () => void) => id ? query.subscribe(id, listener) : () => {}, [query, id]);
  const snapshot = () => id ? query.snapshot(id) : NONE;
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export const useHistory = (id: string | null) => useLive(historyQuery, id);
export const useProblems = (id: string | null) => useLive(problemsQuery, id);

/** Problem count for the nav badge, errors and warnings only (problemCount). null while unknown. */
export function useProblemCount(archiveId: string | null): number | null {
  return problemCount(useProblems(archiveId).value);
}
