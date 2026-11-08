// Per-archive cache of a host query like desktop.getHistory. The views and the nav badges share
// it. sidebarData.ts creates the instances and refreshes them on host events.
//
// Subscribers keep seeing the last value while a refresh is in flight. Each archive has at most
// one request running. A refresh() during one queues another because the running one may
// predate the change. An answer to a request that started before a set() doesn't replace it.
import { errorMessage } from "../common";

/** value is undefined until the first answer. error is why the last request failed. */
export interface LiveSnapshot<T> {
  value: T | undefined;
  error: string | null;
  /** A request is in flight */
  loading: boolean;
}

interface Entry<T> {
  snapshot: LiveSnapshot<T>;
  listeners: Set<() => void>;
  /** Bumped by every set(). flight holds the generation its request started at. */
  generation: number;
  flight: number | null;
  again: boolean;
  /** Clock tick of the last unsubscribe. The longest unwatched entries are evicted first. */
  unshownSince: number;
}

const NOTHING: LiveSnapshot<never> = Object.freeze({ value: undefined, error: null, loading: false });

export class LiveQuery<T> {
  private entries = new Map<string, Entry<T>>();
  private clock = 0;
  private readonly load: (id: string) => Promise<T>;
  private readonly keep: number;
  private readonly onActive: ((active: boolean) => void) | undefined;

  /** keep is how many unwatched archives stay cached. onActive gets true with the first
      subscriber of any archive and false when the last one leaves. sidebarData.ts starts and
      stops its host listeners with it. */
  constructor(load: (id: string) => Promise<T>, keep = 8, onActive?: (active: boolean) => void) {
    this.load = load;
    this.keep = keep;
    this.onActive = onActive;
  }

  /** The same object until it changes, for useSyncExternalStore */
  snapshot(id: string): LiveSnapshot<T> {
    return this.entries.get(id)?.snapshot ?? NOTHING;
  }

  /** Fetches on the first subscriber because an unwatched archive may have changed meanwhile.
      Returns the unsubscribe function. */
  subscribe(id: string, listener: () => void): () => void {
    const wasActive = this.active();
    let entry = this.entries.get(id);
    const fresh = !entry || entry.listeners.size === 0;
    if (!entry) {
      entry = { snapshot: NOTHING, listeners: new Set(), generation: 0, flight: null, again: false, unshownSince: 0 };
      this.entries.set(id, entry);
    }
    entry.listeners.add(listener);
    if (!wasActive) this.onActive?.(true);
    if (fresh) this.request(id, entry);
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size) return;
      entry.unshownSince = ++this.clock;
      this.forgetUnshown();
      if (!this.active()) this.onActive?.(false);
    };
  }

  /** Fetches again for a watched archive, or every watched one for null. Unwatched archives
      fetch on their next subscribe. */
  refresh(id: string | null): void {
    for (const [key, entry] of this.entries) if ((id === null || key === id) && entry.listeners.size) this.request(key, entry);
  }

  /** Shows a value the page already has, e.g. the host's reply to an edit. An answer to a
      request that started earlier won't replace it. */
  set(id: string, value: T): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.generation++;
    if (entry.flight !== null) entry.again = true;
    this.update(entry, { value, error: null, loading: entry.flight !== null });
  }

  /** Drops unwatched archives that are no longer open */
  retain(ids: readonly string[]): void {
    const open = new Set(ids);
    for (const [key, entry] of this.entries) if (!open.has(key) && !entry.listeners.size) this.entries.delete(key);
  }

  private active(): boolean {
    for (const entry of this.entries.values()) if (entry.listeners.size) return true;
    return false;
  }

  private request(id: string, entry: Entry<T>) {
    if (entry.flight !== null) { entry.again = true; return; }
    const generation = entry.generation;
    entry.flight = generation;
    entry.again = false;
    if (!entry.snapshot.loading) this.update(entry, { ...entry.snapshot, loading: true });
    const settle = (patch: Partial<LiveSnapshot<T>>) => {
      entry.flight = null;
      // Dropped by retain() meanwhile
      if (this.entries.get(id) !== entry) return;
      const current = entry.generation === generation;
      const again = entry.again || !current;
      if (current) this.update(entry, { ...entry.snapshot, ...patch, loading: again && entry.listeners.size > 0 });
      if (again && entry.listeners.size) this.request(id, entry);
      else if (!current || entry.snapshot.loading) this.update(entry, { ...entry.snapshot, loading: false });
    };
    let promise: Promise<T>;
    try {
      promise = this.load(id);
    } catch (error) {
      promise = Promise.reject(error);
    }
    promise.then(value => settle({ value, error: null }),
      (error: unknown) => settle({ error: errorMessage(error) }));
  }

  private update(entry: Entry<T>, snapshot: LiveSnapshot<T>) {
    entry.snapshot = snapshot;
    for (const listener of [...entry.listeners]) listener();
  }

  private forgetUnshown() {
    const unshown = [...this.entries].filter(([, entry]) => !entry.listeners.size && entry.flight === null);
    if (unshown.length <= this.keep) return;
    unshown.sort(([, one], [, other]) => one.unshownSince - other.unshownSince);
    for (const [key] of unshown.slice(0, unshown.length - this.keep)) this.entries.delete(key);
  }
}
