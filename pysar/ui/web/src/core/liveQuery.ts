import { errorMessage } from "./common";

/** Current value, error and loading flag of one archive's cached query. */
export interface LiveSnapshot<T> {
  value: T | undefined;
  error: string | null;
  loading: boolean;
}

interface Entry<T> {
  snapshot: LiveSnapshot<T>;
  listeners: Set<() => void>;

  // Incremented on set() so in-flight requests from an older generation do not
  // overwrite a newer value handed directly to the page.
  generation: number;
  flight: number | null;
  again: boolean;
  unshownSince: number;
}

const NOTHING: LiveSnapshot<never> = Object.freeze({
  value: undefined,
  error: null,
  loading: false,
});

/**
 * Per-archive query store compatible with useSyncExternalStore.
 *
 * Subscribers keep seeing the last snapshot while a refresh is in flight. If
 * refresh() is called while a request is already running, one follow-up request
 * is queued behind it.
 */
export class LiveQuery<T> {
  private entries = new Map<string, Entry<T>>();
  private clock = 0;
  private readonly load: (id: string) => Promise<T>;
  private readonly keep: number;
  private readonly onActive: ((active: boolean) => void) | undefined;

  /**
   * Keep up to keep unwatched archives cached. onActive receives true when the
   * first subscriber arrives and false when the last one leaves.
   */
  constructor(load: (id: string) => Promise<T>, keep = 8, onActive?: (active: boolean) => void) {
    this.load = load;
    this.keep = keep;
    this.onActive = onActive;
  }

  /** Return the archive's latest snapshot, stable until updated. */
  snapshot(id: string): LiveSnapshot<T> {
    return this.entries.get(id)?.snapshot ?? NOTHING;
  }

  /**
   * Subscribe to changes on an archive's snapshot.
   *
   * The first subscriber triggers a fresh fetch because the archive may have
   * changed while no view was watching it.
   */
  subscribe(id: string, listener: () => void): () => void {
    const wasActive = this.active();
    let entry = this.entries.get(id);
    const fresh = !entry || entry.listeners.size === 0;

    if (!entry) {
      entry = {
        snapshot: NOTHING,
        listeners: new Set(),
        generation: 0,
        flight: null,
        again: false,
        unshownSince: 0,
      };
      this.entries.set(id, entry);
    }

    entry.listeners.add(listener);

    if (!wasActive) {
      this.onActive?.(true);
    }

    if (fresh) {
      this.request(id, entry);
    }

    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size > 0) {
        return;
      }

      entry.unshownSince = ++this.clock;
      this.forgetUnshown();

      if (!this.active()) {
        this.onActive?.(false);
      }
    };
  }

  /** Refetch one watched archive, or every watched archive when id is null. */
  refresh(id: string | null): void {
    for (const [key, entry] of this.entries) {
      if ((id === null || key === id) && entry.listeners.size > 0) {
        this.request(key, entry);
      }
    }
  }

  /** Store a value already on the page and ignore older in-flight replies. */
  set(id: string, value: T): void {
    const entry = this.entries.get(id);
    if (!entry) {
      return;
    }

    entry.generation++;
    if (entry.flight !== null) {
      entry.again = true;
    }

    this.update(entry, { value, error: null, loading: entry.flight !== null });
  }

  /** Drop unwatched archives whose tabs have closed. */
  retain(ids: readonly string[]): void {
    const open = new Set(ids);

    for (const [key, entry] of this.entries) {
      if (!open.has(key) && entry.listeners.size === 0) {
        this.entries.delete(key);
      }
    }
  }

  private active(): boolean {
    for (const entry of this.entries.values()) {
      if (entry.listeners.size > 0) {
        return true;
      }
    }

    return false;
  }

  private request(id: string, entry: Entry<T>): void {
    if (entry.flight !== null) {
      entry.again = true;
      return;
    }

    const generation = entry.generation;
    entry.flight = generation;
    entry.again = false;

    if (!entry.snapshot.loading) {
      this.update(entry, { ...entry.snapshot, loading: true });
    }

    const settle = (patch: Partial<LiveSnapshot<T>>): void => {
      entry.flight = null;

      // retain() may have evicted the archive while the request was in flight.
      if (this.entries.get(id) !== entry) {
        return;
      }

      const current = entry.generation === generation;
      const again = entry.again || !current;

      if (current) {
        this.update(entry, {
          ...entry.snapshot,
          ...patch,
          loading: again && entry.listeners.size > 0,
        });
      }

      if (again && entry.listeners.size > 0) {
        this.request(id, entry);
      } else if (!current || entry.snapshot.loading) {
        this.update(entry, { ...entry.snapshot, loading: false });
      }
    };

    let promise: Promise<T>;
    try {
      promise = this.load(id);
    } catch (error) {
      promise = Promise.reject(error);
    }

    promise.then(
      value => settle({ value, error: null }),
      (error: unknown) => settle({ error: errorMessage(error) }),
    );
  }

  private update(entry: Entry<T>, snapshot: LiveSnapshot<T>): void {
    entry.snapshot = snapshot;

    for (const listener of [...entry.listeners]) {
      listener();
    }
  }

  private forgetUnshown(): void {
    const unshown = [...this.entries].filter(([, entry]) => entry.listeners.size === 0 && entry.flight === null);
    if (unshown.length <= this.keep) {
      return;
    }

    unshown.sort(([, one], [, other]) => one.unshownSince - other.unshownSince);

    for (const [key] of unshown.slice(0, unshown.length - this.keep)) {
      this.entries.delete(key);
    }
  }
}
