// Fetch queue and cache for the track lists of sequences that become streams.
//
// The host plays each sequence through under the archive's lock to collect its
// tracks, so requests run one at a time and each sound is fetched once. An
// opening panel jumps the queue. Entries live as long as the sheet and are
// keyed to the plan's source revision (PastePlan.sourceRevision). A new
// revision refetches stale entries. Tracks that arrive for a revision other
// than the plan's mark the store outdated, so the sheet replans.

import type { SequenceTracks } from "../../../shared/pasting";
import { errorMessage } from "../../core/common";
import { TRACKS_TIMED_OUT } from "./transferWords";

/** Cached track data while loading or after a host answer. */
export type TracksEntry =
  | { status: "loading" }
  | { status: "ready"; tracks: SequenceTracks }
  | { status: "error"; message: string };

type Fetch = (id: string, soundId: number) => Promise<SequenceTracks | { error: string }>;

// After this the queue moves on. The host may be waiting for the archive's lock
// while a paste holds it. A late answer is still accepted.
const TRACKS_WAIT_MS = 10000;
export const LATE = TRACKS_TIMED_OUT;

interface Asked {
  key: string;
  soundId: number;

  /** SequenceTracksStore.epoch at request time. */
  epoch: number;
}

/**
 * Track lists for one source archive's sequences.
 *
 * Keyed by sound id and name. A different name at the same id counts as a
 * different sound.
 */
export class SequenceTracksStore {
  private readonly entries = new Map<string, { soundId: number; entry: TracksEntry }>();
  private readonly queue: Omit<Asked, "epoch">[] = [];
  private readonly listeners = new Set<() => void>();
  private busy = false;
  private readonly sourceId: string;
  private readonly fetch: Fetch;
  private readonly waitMs: number;

  // revision: the plan's source revision, null before the first plan. epoch
  // counts revision changes so answers to older requests can be recognized.
  private revision: number | null = null;
  private epoch = 0;
  private outdated = false;
  private version = 0;

  constructor(sourceId: string, fetch: Fetch, waitMs = TRACKS_WAIT_MS) {
    this.sourceId = sourceId;
    this.fetch = fetch;
    this.waitMs = waitMs;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * A counter that goes up on every change. Readers that depend on several
   * sounds pass it to useSyncExternalStore.
   */
  changes = () => this.version;

  /**
   * Whether tracks requested under the current plan came back for another
   * source revision. The sheet should then replan.
   */
  isOutdated = () => this.outdated;

  /** Undefined until requested. */
  get(soundId: number, name: string): TracksEntry | undefined {
    return this.entries.get(keyOf(soundId, name))?.entry;
  }

  /**
   * Call with each plan's PastePlan.sourceRevision.
   *
   * Refetches ready entries from another revision. On a revision change it also
   * refetches errors, since they were about the old source. Ready entries are
   * checked even when the revision is unchanged. An undo can return to a
   * revision while newer tracks arrived.
   */
  revise(revision: number | null | undefined) {
    if (typeof revision !== "number") {
      return;
    }

    const before = this.revision;
    const another = revision !== before;
    const outdated = this.outdated;
    this.revision = revision;
    this.outdated = false;
    if (another) {
      this.epoch++;
    }
    let asked = false;
    for (const [key, { soundId, entry }] of this.entries) {
      const stale =
        entry.status === "ready"
          ? entry.tracks.revision !== undefined && entry.tracks.revision !== revision
          : entry.status === "error" && another && before !== null;
      if (!stale) {
        continue;
      }

      this.ask(key, soundId, false, false);
      asked = true;
    }
    if (!another && !asked && !outdated) {
      return;
    }

    this.changed();
    void this.next();
  }

  /**
   * Queues a fetch unless the sound is loaded, loading or failed. Pass soon
   * when a panel shows the sound now. The fetch then goes to the front of the
   * queue.
   *
   * Errors stay until retry() so the panel can show them.
   */
  request(soundId: number, name: string, soon = false) {
    const key = keyOf(soundId, name);
    const known = this.entries.get(key)?.entry;
    if (known?.status === "ready" || known?.status === "error") {
      return;
    }

    if (known?.status === "loading") {
      // Already queued. Move it up if a panel wants it now.
      const waiting = this.queue.findIndex(each => each.key === key);
      if (soon && waiting > 0) {
        this.queue.unshift(...this.queue.splice(waiting, 1));
      }
      return;
    }
    this.ask(key, soundId, soon);
  }

  /**
   * Refetches a failed entry at the front of the queue (the panel's Try Again).
   */
  retry(soundId: number, name: string) {
    const key = keyOf(soundId, name);
    if (this.entries.get(key)?.entry.status === "error") {
      this.ask(key, soundId, true);
    }
  }

  private ask(key: string, soundId: number, soon: boolean, tell = true) {
    this.entries.set(key, { soundId, entry: { status: "loading" } });
    if (!this.queue.some(each => each.key === key)) {
      if (soon) {
        this.queue.unshift({ key, soundId });
      } else {
        this.queue.push({ key, soundId });
      }
    }
    if (!tell) {
      return;
    }

    this.changed();
    void this.next();
  }

  /**
   * Forgets the queued requests. The sheet calls this when it closes and
   * before a paste, since the paste holds the source's lock.
   */
  cancel() {
    const dropped = this.queue.splice(0);
    for (const { key } of dropped) {
      this.entries.delete(key);
    }
    if (dropped.length) {
      this.changed();
    }
  }

  private async next() {
    if (this.busy) {
      return;
    }

    const waiting = this.queue.shift();
    if (!waiting) {
      return;
    }

    const asked: Asked = { ...waiting, epoch: this.epoch };
    this.busy = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = this.fetch(this.sourceId, asked.soundId);
    try {
      // On timeout, record LATE and move on but still accept the real answer.
      const late = new Promise<"late">(resolve => {
        timer = setTimeout(() => resolve("late"), this.waitMs);
      });
      const first = await Promise.race([answer, late]);
      if (first === "late") {
        this.settle(asked, { error: LATE });
        answer.then(
          told => this.settle(asked, told, true),
          (reason: unknown) => this.settle(asked, { error: errorMessage(reason) }, true),
        );
      } else {
        this.settle(asked, first);
      }
    } catch (reason) {
      this.settle(asked, { error: errorMessage(reason) });
    } finally {
      clearTimeout(timer);
      this.busy = false;
      void this.next();
    }
  }

  /**
   * Stores an answer unless the entry was re-requested or dropped since. A late
   * answer only replaces a LATE error.
   */
  private settle(asked: Asked, answer: SequenceTracks | { error: string }, late = false) {
    const known = this.entries.get(asked.key)?.entry;
    const waited = late
      ? known?.status === "error" && known.message === LATE
      : known?.status === "loading" && !this.queue.some(each => each.key === asked.key);
    if (!waited) {
      return;
    }

    if ("error" in answer) {
      this.set(asked.key, asked.soundId, { status: "error", message: answer.error });
      return;
    }
    const told = answer.revision;
    if (told === undefined || this.revision === null || told === this.revision) {
      this.set(asked.key, asked.soundId, { status: "ready", tracks: answer });
    } else if (asked.epoch === this.epoch) {
      // Requested under the current plan but for another revision. The source
      // changed.
      this.outdated = true;
      this.set(asked.key, asked.soundId, { status: "ready", tracks: answer });
    } else {
      // Requested before this plan, possibly for an older revision. Refetch.
      this.ask(asked.key, asked.soundId, false);
    }
  }

  private set(key: string, soundId: number, entry: TracksEntry) {
    this.entries.set(key, { soundId, entry });
    this.changed();
  }

  private changed() {
    this.version++;
    for (const listener of [...this.listeners]) {
      listener();
    }
  }
}

const keyOf = (soundId: number, name: string) => `${soundId}\u0000${name}`;
