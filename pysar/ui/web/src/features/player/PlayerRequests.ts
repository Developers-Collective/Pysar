import type { PlaybackState } from "../../../shared/playback";
import { noTracks, type PlayerState } from "./playerTypes";
import { PLAYBACK_UNAVAILABLE } from "./playerWords";
import type { SoundPlayer } from "./SoundPlayer";

// How long in ms a request waits for the host's answer before the player
// moves on without it.
const REQUEST_WAIT_MS = 4000;

/** Order host replies so stale playback states cannot replace newer ones. */
export class PlayerRequests {
  private readonly owner: SoundPlayer;

  // The host answers every play, seek and stop with a revision. States from
  // older revisions are stale. While a request is in flight the newest state
  // waits for its answer.
  revision = 0;
  private requests = 0;
  private latest: PlaybackState | null = null;

  constructor(owner: SoundPlayer) {
    this.owner = owner;
  }

  /**
   * Send a request that starts a new host state revision, like play or stop.
   *
   * Pass the player's generation from when the request was made. A refused
   * request then fails the player, unless the player has moved on since.
   * Without generation a refusal is ignored.
   */
  async request(send: () => Promise<{ revision: number } | null>, generation?: number) {
    this.requests++;
    try {
      const sent = send();

      // Host states are held back while a request is in flight. An answer that
      // never comes would freeze the player, so stop waiting after
      // REQUEST_WAIT_MS.
      const answer = await inTime(sent);

      // A late answer still counts when it arrives, like a refusal to play.
      if (answer === "late") {
        void sent.then(
          late => this.answered(late, generation),
          error => this.refused(error, generation),
        );
      } else {
        this.answered(answer, generation);
      }
    } catch (error) {
      this.refused(error, generation);
    } finally {
      this.requests--;
      if (!this.requests && this.latest && this.latest.revision >= this.revision) {
        this.apply(this.latest);
      }
    }
  }

  private answered(answer: { revision: number } | null, generation?: number) {
    if (answer) {
      this.revision = Math.max(this.revision, answer.revision);
    } else {
      this.refused(new Error(PLAYBACK_UNAVAILABLE), generation);
    }
  }

  private refused(error: unknown, generation?: number) {
    if (generation !== undefined && generation === this.owner.generation) {
      this.owner.fail(error);
    }
  }

  /**
   * Send a pause or resume, then sync with the host.
   *
   * Host states are held back until the host answers, as for request(). A
   * state that the host pushed before the pause would otherwise undo the
   * pause.
   */
  async hold(send: () => Promise<void>) {
    this.requests++;
    try {
      await inTime(send());
    } catch {
      // The sync below picks up the real state.
    } finally {
      this.requests--;
    }

    await this.sync();
  }

  /** Sync with the host after a request that starts no playback revision. */
  private async sync() {
    const state = await this.owner.desktop.getPlaybackState();
    if (state && !this.requests && state.revision >= this.revision) {
      this.apply(state);
    }
  }

  /** Take a state that the host pushed unless a request awaits its answer. */
  receive = (state: PlaybackState) => {
    this.latest = state;
    if (!this.requests && state.revision >= this.revision) {
      this.apply(state);
    }
  };

  private apply(host: PlaybackState) {
    const current = this.owner.state;
    const { documentId, sound } = current;
    if (!documentId || !sound || host.documentId !== documentId || host.soundId !== sound.sound_id) {
      // The host stopped on its own, like when the archive closed.
      const active = current.status === "loading" || current.status === "playing" || current.status === "paused";
      if (host.status === "idle" && sound && active) {
        this.owner.update({ status: "idle", notes: "", noteTracks: noTracks });
      }

      return;
    }

    const live = Boolean(current.selection.eventLive);
    if (host.duration !== null && !live) {
      this.owner.timing.durations.remember(documentId, sound.sound_id, host.duration, current.selection);
    }

    const patch: Partial<PlayerState> = {
      status: host.status,
      position: host.position,
      error: host.error,
      unsupported: Boolean(host.error && host.unsupported),
      missingFile: host.missingFile,
      notes: host.notes,
      noteTracks: host.noteTracks.length ? host.noteTracks : noTracks,
    };

    // A live event has no length or loop. Other sounds keep the cached
    // duration until the host has timed them.
    if (live) {
      patch.duration = null;
      patch.timing = false;
      patch.loop = null;
    } else {
      patch.duration = host.duration ?? current.duration;
      patch.timing = host.timing;
      patch.loop = host.loop ?? current.loop;
    }

    const ended = host.status === "ended" && current.status !== "ended";
    this.owner.update(patch);
    if (ended) {
      void this.owner.navigation.playNext(current, this.owner.generation);
    }
  }
}

/** Return the call's result, or "late" after REQUEST_WAIT_MS. */
function inTime<T>(call: Promise<T>): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">(resolve => {
    timer = setTimeout(() => resolve("late"), REQUEST_WAIT_MS);
  });

  return Promise.race([call, late]).finally(() => clearTimeout(timer));
}
