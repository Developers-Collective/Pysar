import type { PreviewSelection } from "../../shared/playback";

/** SoundPlayer's cache of host-timed durations. Keyed by archive, sound and preview selection. */
export class DurationCache {
  private durations = new Map<string, number>();
  // Per-archive change counter (edits, undos, redos). A duration timed before a change is stale.
  private changes = new Map<string, number>();

  /** Compare before and after awaiting a duration to tell whether it's still current. */
  changeOf(documentId: string): number {
    return this.changes.get(documentId) ?? 0;
  }

  get(documentId: string, soundId: number, selection: PreviewSelection = {}): number | undefined {
    return this.durations.get(this.key(documentId, soundId, selection));
  }

  has(documentId: string, soundId: number): boolean {
    return this.durations.has(this.key(documentId, soundId));
  }

  /** Drops all of an archive's durations after an edit. Any sound can change, like ones sharing
      a wave or stream file. */
  forget(documentId: string) {
    this.changes.set(documentId, (this.changes.get(documentId) ?? 0) + 1);
    for (const key of this.durations.keys()) if (key.startsWith(`${documentId}/`)) this.durations.delete(key);
  }

  remember(documentId: string, soundId: number, duration: number | null, selection: PreviewSelection = {}) {
    if (duration === null || !Number.isFinite(duration) || duration < 0) return;
    const key = this.key(documentId, soundId, selection);
    this.durations.delete(key);
    this.durations.set(key, duration);
    if (this.durations.size > 64) this.durations.delete(this.durations.keys().next().value!);
  }

  /** Drops everything of archives not in live. */
  keepOnly(live: ReadonlySet<string>) {
    for (const key of this.durations.keys()) if (!live.has(key.slice(0, key.lastIndexOf("/")))) this.durations.delete(key);
    for (const id of this.changes.keys()) if (!live.has(id)) this.changes.delete(id);
  }

  /** Drops every duration but keeps the change counters. */
  clear() {
    this.durations.clear();
  }

  private key(documentId: string, soundId: number, selection: PreviewSelection = {}) {
    return `${documentId}/${soundId}${selection.eventLive ? `:live:${selection.eventLive}` : ""}${selection.eventPreview ? `:event:${selection.eventPreview}` : ""}${selection.sequenceDraft ? `:draft:${selection.sequenceDraft}` : ""}${selection.variation ? `:${selection.variation}` : ""}`;
  }
}
