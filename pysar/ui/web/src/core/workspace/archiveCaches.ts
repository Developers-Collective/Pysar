const caches = new Set<Map<string, unknown>>();

/**
 * Create a map for per-archive state. An entry is cleared when its tab closes.
 *
 * Keys may be an archive ID ("doc1") or prefixed with one ("doc1:3", "doc1/3").
 */
export function archiveCache<T>(): Map<string, T> {
  const cache = new Map<string, T>();
  caches.add(cache);

  return cache;
}

/** Delete cached entries for archives that are no longer in open. */
export function forgetClosedArchives(open: Iterable<string>): void {
  const ids = new Set(open);

  for (const cache of caches) {
    for (const key of cache.keys()) {
      const archiveId = key.split(/[:/]/, 1)[0]!;
      if (!ids.has(key) && !ids.has(archiveId)) {
        cache.delete(key);
      }
    }
  }
}
