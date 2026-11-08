// Per-archive caches that live outside React, like a view's last state. App calls
// forgetClosedArchives with the open tabs, and the caches drop entries for the rest.
const caches = new Set<Map<string, unknown>>();

/** A map keyed by archive id that drops entries once their tab is gone */
export function archiveCache<T>(): Map<string, T> {
  const cache = new Map<string, T>();
  caches.add(cache);
  return cache;
}

export function forgetClosedArchives(open: Iterable<string>) {
  const ids = new Set(open);
  for (const cache of caches) for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
}
