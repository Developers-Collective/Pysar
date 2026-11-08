import type { SoundRow } from "../../shared/archives";
import type { PlayerState } from "../sounds/SoundPlayer";

const HEARD = new Set(["loading", "playing"]);

/** The part of SoundPlayer that TrackAudition uses. */
export interface AuditionPlayer {
  subscribe(listener: () => void): () => void;
  getSnapshot(): PlayerState;
  play(documentId: string, sound: SoundRow, position?: number, paused?: boolean, list?: null, selection?: { tracks: number[] }): Promise<void>;
  stop(): void;
}

/** Solo playback of single sequence tracks from the paste sheet, through the window's player.

    A track starts at the sound's current position if it's already playing, so switching
    tracks compares them in place. Otherwise it starts at 0. It plays with list null so
    Autoplay doesn't continue into the list. Pressing the same track again stops it. The
    sheet calls stop() on close and before a paste, since the paste holds the archive's lock.
    It also cancels a toggle still waiting for its row. */
export class TrackAudition {
  private started = false;
  // Bumped by every toggle and stop. A toggle whose row arrives after a newer bump does nothing.
  private generation = 0;
  private readonly rows = new Map<number, SoundRow>();
  private revision: number | null = null;
  private readonly player: AuditionPlayer;
  private readonly sourceId: string;
  private readonly rowOf: (id: string, soundId: number) => Promise<SoundRow | null>;

  constructor(player: AuditionPlayer, sourceId: string, rowOf: (id: string, soundId: number) => Promise<SoundRow | null>) {
    this.player = player;
    this.sourceId = sourceId;
    this.rowOf = rowOf;
  }

  subscribe = (listener: () => void) => this.player.subscribe(listener);

  /** Call with the source's ArchiveDocument.editRevision. A change clears cached rows, since an
      undo or paste can put another sound at an index. */
  revise(revision: number | null) {
    if (revision === this.revision) return;
    this.revision = revision;
    this.rows.clear();
  }

  /** "soundId/track/status" for a solo track of the source, else "". A string so
      useSyncExternalStore only re-renders when this changes, not on every position tick. */
  snapshot = (): string => {
    const { documentId, sound, status, selection } = this.player.getSnapshot();
    const tracks = selection.tracks;
    if (documentId !== this.sourceId || !sound || tracks?.length !== 1 || selection.variation || selection.sequenceDraft || !HEARD.has(status)) return "";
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
      if (!row) return;
      if (revision === this.revision) this.rows.set(soundId, row);
      // Stopped or another track pressed while the row loaded.
      if (generation !== this.generation) return;
    }
    const state = this.player.getSnapshot();
    const along = state.documentId === this.sourceId && state.sound?.sound_id === soundId && !state.selection.variation && !state.selection.sequenceDraft
      && (state.status === "playing" || state.status === "paused" || state.status === "loading");
    this.started = true;
    void this.player.play(this.sourceId, row, along ? state.position : 0, false, null, { tracks: [track] });
  }

  /** Stops the sheet's playback and cancels a pending toggle. Leaves other playback alone. */
  stop() {
    this.generation++;
    if (this.started && this.snapshot()) this.player.stop();
    this.started = false;
  }
}

/** Parses TrackAudition.snapshot() for soundId. */
export function heardIn(snapshot: string, soundId: number): { track: number; loading: boolean } | null {
  const [sound, track, status] = snapshot.split("/");
  if (!snapshot || Number(sound) !== soundId) return null;
  return { track: Number(track), loading: status === "loading" };
}
