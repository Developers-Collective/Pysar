import type { SoundRow } from "../../../shared/archives";
import type { PlayerState } from "../player/playerTypes";

const HEARD = new Set(["loading", "playing"]);

/** The part of SoundPlayer that TrackAudition uses. */
export interface AuditionPlayer {
  subscribe(listener: () => void): () => void;
  getSnapshot(): PlayerState;
  play(
    documentId: string,
    sound: SoundRow,
    position?: number,
    paused?: boolean,
    list?: null,
    selection?: { tracks: number[] },
  ): Promise<void>;
  stop(): void;
}

/**
 * Solo playback of single sequence tracks from the paste sheet, through the
 * window's player.
 *
 * A track starts at the sound's current position if it's already playing, so
 * switching tracks compares them in place. Otherwise it starts at 0. A track
 * plays with list null so Autoplay doesn't continue into the list. Pressing
 * the same track again stops it.
 *
 * The sheet calls stop() on close and before a paste, since the paste holds
 * the archive's lock. stop() also cancels a toggle that still waits for the
 * sound's row.
 */
export class TrackAudition {
  private started = false;

  // Bumped by every toggle and stop. A toggle whose row arrives after a newer
  // bump does nothing.
  private generation = 0;
  private readonly rows = new Map<number, SoundRow>();
  private revision: number | null = null;
  private readonly player: AuditionPlayer;
  private readonly sourceId: string;
  private readonly rowOf: (id: string, soundId: number) => Promise<SoundRow | null>;

  constructor(
    player: AuditionPlayer,
    sourceId: string,
    rowOf: (id: string, soundId: number) => Promise<SoundRow | null>,
  ) {
    this.player = player;
    this.sourceId = sourceId;
    this.rowOf = rowOf;
  }

  subscribe = (listener: () => void) => this.player.subscribe(listener);

  /**
   * Pass the source's current ArchiveDocument.editRevision. A new revision
   * clears the cached rows. After an undo or a paste, an ID can belong to
   * another sound.
   */
  revise(revision: number | null) {
    if (revision === this.revision) {
      return;
    }

    this.revision = revision;
    this.rows.clear();
  }

  /**
   * The solo track of the source that the player loads or plays, like
   * "117/2/playing" for sound ID, track and status. Returns "" when no solo
   * track of the source is heard.
   *
   * The result is a string so useSyncExternalStore re-renders only when it
   * changes, not on every position tick.
   */
  snapshot = (): string => {
    const { documentId, sound, status, selection } = this.player.getSnapshot();
    const tracks = selection.tracks;
    if (
      documentId !== this.sourceId ||
      !sound ||
      tracks?.length !== 1 ||
      selection.variation ||
      selection.sequenceDraft ||
      !HEARD.has(status)
    ) {
      return "";
    }

    return `${sound.sound_id}/${tracks[0]}/${status}`;
  };

  async toggle(soundId: number, track: number) {
    const generation = ++this.generation;
    const heard = heardIn(this.snapshot(), soundId);
    if (heard?.track === track) {
      this.started = false;
      this.player.stop();
      return;
    }
    let row = this.rows.get(soundId) ?? null;
    if (!row) {
      const revision = this.revision;
      row = await this.rowOf(this.sourceId, soundId).catch(() => null);
      if (!row) {
        return;
      }

      if (revision === this.revision) {
        this.rows.set(soundId, row);
      }

      // Give up if the sheet stopped or another track was pressed while the
      // row loaded.
      if (generation !== this.generation) {
        return;
      }
    }
    const state = this.player.getSnapshot();
    const along =
      state.documentId === this.sourceId &&
      state.sound?.sound_id === soundId &&
      !state.selection.variation &&
      !state.selection.sequenceDraft &&
      (state.status === "playing" || state.status === "paused" || state.status === "loading");
    this.started = true;
    void this.player.play(this.sourceId, row, along ? state.position : 0, false, null, { tracks: [track] });
  }

  /**
   * Stop the solo track that the sheet started and cancel a pending toggle.
   * Playback that the sheet didn't start goes on.
   */
  stop() {
    this.generation++;
    if (this.started && this.snapshot()) {
      this.player.stop();
    }
    this.started = false;
  }
}

/**
 * Read a TrackAudition.snapshot() string. Returns the track heard for
 * soundId, or null when no solo track of that sound is heard.
 */
export function heardIn(snapshot: string, soundId: number): { track: number; loading: boolean } | null {
  const [sound, track, status] = snapshot.split("/");
  if (!snapshot || Number(sound) !== soundId) {
    return null;
  }

  return { track: Number(track), loading: status === "loading" };
}
