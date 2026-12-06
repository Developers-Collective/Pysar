import type { PreviewSelection } from "../../../shared/playback";

// The cache keeps this many durations and drops the one used least recently.
const MAX_DURATIONS = 64;

/**
 * Durations in seconds that the host timed, by archive, sound and preview
 * selection. Tracks share a timeline, so picked tracks keep the duration of
 * the whole sound.
 */
export class DurationCache {
  private durations = new Map<string, number>();

  // How often each archive changed through edits, undos and redos. A duration
  // timed before a change is stale.
  private changes = new Map<string, number>();

  /**
   * Return an archive's change counter. It starts at 0 and goes up by one
   * each time forget() runs for the archive.
   *
   * Read the counter before and after awaiting a duration from the host. A
   * different number means the archive changed meanwhile. The duration is
   * then stale.
   */
  changeOf(documentId: string): number {
    return this.changes.get(documentId) ?? 0;
  }

  get(documentId: string, soundId: number, selection: PreviewSelection = {}): number | undefined {
    return this.durations.get(this.key(documentId, soundId, selection));
  }

  /** Whether the sound's duration without a selection is known. */
  has(documentId: string, soundId: number): boolean {
    return this.durations.has(this.key(documentId, soundId));
  }

  /**
   * Forget all durations of an archive after an edit. An edit can change any
   * sound of the archive, like the sounds that share a wave or stream file.
   */
  forget(documentId: string) {
    this.changes.set(documentId, this.changeOf(documentId) + 1);
    for (const key of this.durations.keys()) {
      if (key.startsWith(`${documentId}/`)) {
        this.durations.delete(key);
      }
    }
  }

  /** Keep a duration. Null, negative and infinite ones are ignored. */
  remember(documentId: string, soundId: number, duration: number | null, selection: PreviewSelection = {}) {
    if (duration === null || !Number.isFinite(duration) || duration < 0) {
      return;
    }

    // Deleting first moves the key to the end of the map, past the durations
    // that were used before.
    const key = this.key(documentId, soundId, selection);
    this.durations.delete(key);
    this.durations.set(key, duration);
    if (this.durations.size > MAX_DURATIONS) {
      this.durations.delete(this.durations.keys().next().value!);
    }
  }

  /** Forget the durations and change counters of archives not in live. */
  keepOnly(live: ReadonlySet<string>) {
    for (const key of this.durations.keys()) {
      if (!live.has(key.slice(0, key.lastIndexOf("/")))) {
        this.durations.delete(key);
      }
    }

    for (const id of this.changes.keys()) {
      if (!live.has(id)) {
        this.changes.delete(id);
      }
    }
  }

  /** Forget every duration but keep the change counters. */
  clear() {
    this.durations.clear();
  }

  /**
   * Return the map key of a sound's duration: the archive's ID and the sound's
   * ID, then each part of selection that changes the duration.
   */
  private key(documentId: string, soundId: number, selection: PreviewSelection = {}): string {
    let key = `${documentId}/${soundId}`;
    if (selection.eventLive) {
      key += `:live:${selection.eventLive}`;
    }

    if (selection.eventPreview) {
      key += `:event:${selection.eventPreview}`;
    }

    if (selection.sequenceDraft) {
      key += `:draft:${selection.sequenceDraft}`;
    }

    if (selection.variation) {
      key += `:${selection.variation}`;
    }

    return key;
  }
}
