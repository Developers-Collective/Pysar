import { useEffect, useRef, useState } from "react";
import { archiveCache } from "../shell/archiveCaches";
import { errorMessage } from "../common";

/** Debounce in ms before a list or details view asks the host. Arrowing through a list
    shouldn't fetch every row on the way. */
export const SETTLE_MS = 60;

/** Small per-archive answer cache (archiveCaches.ts) */
export interface KeptAnswers<T> {
  get(id: string): T | undefined;
  put(id: string, value: T): void;
}

/** Keeps the latest answers of up to limit archives. accept filters what gets stored. */
export function keptAnswers<T>(limit: number, accept: (value: T) => boolean = () => true): KeptAnswers<T> {
  const kept = archiveCache<T>();
  return {
    get: id => kept.get(id),
    put(id, value) {
      if (!accept(value)) return;
      kept.delete(id);
      kept.set(id, value);
      while (kept.size > limit) kept.delete(kept.keys().next().value!);
    },
  };
}

export interface HostAnswer<T> {
  value: T | undefined;
  error: string | null;
  /** value belongs to another item, kept while this one loads */
  stale: boolean;
  loading: boolean;
  set(value: T): void;
}

/** Fetches an item from the host and refetches when identity or version changes.

    identity names the item, e.g. its id and index. version covers whatever else changes the
    answer, like the archive's editRevision or safe mode. The last value stays while a refetch
    runs. With keep, another item's value also stays until this one's arrives (stale). set()
    shows what an edit answered with.

    settle debounces the request in ms (0 asks at once). With cache, identity must be the archive
    id. The cached answer then shows until the fresh one comes. */
export function useHostFetch<T>(identity: string | null, version: string, load: () => Promise<T>,
  { settle = 0, keep = false, cache }: { settle?: number; keep?: boolean; cache?: KeptAnswers<T> } = {}): HostAnswer<T> {
  const [state, setState] = useState<{ identity: string | null; value: T | undefined; error: string | null; at: string }>(
    { identity: null, value: undefined, error: null, at: "" });
  const loader = useRef(load);
  loader.current = load;
  const asked = `${identity}|${version}`;
  useEffect(() => {
    if (identity === null) return;
    let live = true;
    const ask = () => {
      void loader.current().then(
        value => {
          if (!live) return;
          cache?.put(identity, value);
          setState({ identity, value, error: null, at: asked });
        },
        (error: unknown) => {
          if (live) setState(old => ({ identity, value: old.identity === identity ? old.value : cache?.get(identity),
            error: errorMessage(error), at: asked }));
        });
    };
    if (settle <= 0) {
      ask();
      return () => { live = false; };
    }
    const timer = window.setTimeout(ask, settle);
    return () => { live = false; window.clearTimeout(timer); };
  }, [identity, asked, settle, cache]);
  const same = state.identity === identity;
  const kept = cache && identity !== null ? cache.get(identity) : undefined;
  return {
    value: same ? state.value : kept !== undefined ? kept : keep ? state.value : undefined,
    error: same ? state.error : null,
    stale: !same,
    loading: state.at !== asked,
    set: (value: T) => setState({ identity, value, error: null, at: asked }),
  };
}
