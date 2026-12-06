import { useEffect, useRef, useState } from "react";
import { errorMessage } from "./common";
import { archiveCache } from "./workspace/archiveCaches";

/** Default debounce in ms so list navigation does not fetch every row. */
export const SETTLE_MS = 60;

const RETRY_NULL_MS = 400;

/** Bounded cache of previously fetched host answers. */
export interface KeptAnswers<T> {
  get(id: string): T | undefined;
  put(id: string, value: T): void;
}

/** Keep up to limit accepted answers in LRU order, cleared when tabs close. */
export function keptAnswers<T>(limit: number, accept: (value: T) => boolean = () => true): KeptAnswers<T> {
  const kept = archiveCache<T>();

  return {
    get: id => kept.get(id),
    put(id, value): void {
      if (!accept(value)) {
        return;
      }

      kept.delete(id);
      kept.set(id, value);

      while (kept.size > limit) {
        kept.delete(kept.keys().next().value!);
      }
    },
  };
}

/** Current state of a host query for one selected item and revision. */
export interface HostAnswer<T> {
  value: T | undefined;
  error: string | null;

  /** True while value still comes from the previous identity during a load. */
  stale: boolean;
  loading: boolean;

  /** Store a fresh value directly, such as the host's reply to an edit. */
  set(value: T): void;
}

interface FetchOptions<T> {
  settle?: number;
  keep?: boolean;
  cache?: KeptAnswers<T>;
}

interface FetchState<T> {
  identity: string | null;
  value: T | undefined;
  error: string | null;
  at: string;
}

/**
 * Fetch an answer from the host whenever identity or version changes.
 *
 * Pass settle in ms to debounce rapid selection changes, keep to hold the
 * previous item's value on screen until the next answer arrives, or cache to
 * reuse answers when revisiting items.
 */
export function useHostFetch<T>(
  identity: string | null,
  version: string,
  load: () => Promise<T>,
  { settle = 0, keep = false, cache }: FetchOptions<T> = {},
): HostAnswer<T> {
  const [state, setState] = useState<FetchState<T>>({
    identity: null,
    value: undefined,
    error: null,
    at: "",
  });

  // Read load through a ref so inline arrow callbacks do not reset the timer.
  const loader = useRef(load);
  loader.current = load;

  const asked = `${identity}|${version}`;

  useEffect(() => {
    if (identity === null) {
      return;
    }

    let live = true;

    const ask = (): void => {
      void loader.current().then(
        value => {
          if (!live) {
            return;
          }

          cache?.put(identity, value);
          setState({ identity, value, error: null, at: asked });
        },
        (error: unknown) => {
          if (!live) {
            return;
          }

          setState(old => ({
            identity,
            value: old.identity === identity ? old.value : cache?.get(identity),
            error: errorMessage(error),
            at: asked,
          }));
        },
      );
    };

    if (settle <= 0) {
      ask();

      return () => {
        live = false;
      };
    }

    const timer = window.setTimeout(ask, settle);

    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [identity, asked, settle, cache]);

  const same = state.identity === identity;
  const cached = cache && identity !== null ? cache.get(identity) : undefined;

  // The item's own answer comes first, then a cached one. With keep, the
  // previous item's value stays on screen until the new answer arrives.
  let value: T | undefined;
  if (same) {
    value = state.value;
  } else if (cached !== undefined) {
    value = cached;
  } else if (keep) {
    value = state.value;
  }

  return {
    value,
    error: same ? state.error : null,
    stale: !same,
    loading: state.at !== asked,
    set: (next: T) => setState({ identity, value: next, error: null, at: asked }),
  };
}

/**
 * Run ask after delay ms, retrying once if the host returns null.
 *
 * Preempted background calls (like sequence overviews and scores) return null
 * when another request overtook them, possibly from a second window. Retrying
 * once recovers when the other window's call was for something else.
 */
export function askHost<T>(
  ask: () => Promise<T | null>,
  delay: number,
  answer: (result: T | null) => void,
  fail: (reason: unknown) => void,
): () => void {
  let active = true;
  let timer = 0;

  const send = (retried: boolean): void => {
    ask()
      .then(result => {
        if (!active) {
          return;
        }

        if (!result && !retried) {
          timer = window.setTimeout(() => send(true), RETRY_NULL_MS);
          return;
        }

        answer(result);
      })
      .catch(reason => {
        if (active) {
          fail(reason);
        }
      });
  };

  timer = window.setTimeout(() => send(false), delay);

  return () => {
    active = false;
    window.clearTimeout(timer);
  };
}
