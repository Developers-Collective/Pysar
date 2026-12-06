// A request that a sound's sequence editor opens at the start label's
// alloc_track line. Details sends the request to have reserved tracks edited.
// This code lives apart from SequenceEditor.tsx because that file loads lazily.

// The time of each request, by archive and sound. The editor takes a request
// as it mounts. A request that no editor takes within SOON_MS expires. That
// happens when the sound's editor was already open.
const pending = new Map<string, number>();
const SOON_MS = 10_000;
const key = (documentId: string, soundId: number) => `${documentId}/${soundId}`;

/**
 * Ask the sound's sequence editor to open at the start label the next time it
 * mounts, instead of where the user left the code.
 */
export function revealStart(documentId: string, soundId: number) {
  pending.set(key(documentId, soundId), Date.now());
}

/**
 * Whether the sound's editor should open at its start label. That is the case
 * when revealStart() asked for it less than SOON_MS ago.
 *
 * The editor calls this as it mounts. The request is cleared a microtask later
 * and not at once. StrictMode mounts the editor twice, and both mounts must
 * see the request.
 */
export function takeRevealStart(documentId: string, soundId: number): boolean {
  const name = key(documentId, soundId);
  const asked = pending.get(name);
  if (asked === undefined) {
    return false;
  }

  queueMicrotask(() => pending.delete(name));
  return Date.now() - asked < SOON_MS;
}
