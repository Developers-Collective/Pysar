// Asks the next sequence editor of a sound to open at its start label and alloc_track. The
// inspector uses it to edit reserved tracks. Kept out of SequenceEditor.tsx because that loads lazily.

// Request times by sound. A request not taken within SOON_MS (the editor was already open) expires.
const pending = new Map<string, number>();
const SOON_MS = 10_000;
const key = (documentId: string, soundId: number) => `${documentId}/${soundId}`;

/** Opens the sound's next editor at its start label instead of where it was left. */
export function revealStart(documentId: string, soundId: number) {
  pending.set(key(documentId, soundId), Date.now());
}

/** Whether the sound's editor should open at its start label.

    Called on mount. StrictMode mounts twice. The request is cleared a microtask later. */
export function takeRevealStart(documentId: string, soundId: number): boolean {
  const name = key(documentId, soundId);
  const asked = pending.get(name);
  if (asked === undefined) return false;
  queueMicrotask(() => pending.delete(name));
  return Date.now() - asked < SOON_MS;
}
