import type { PreviewSelection } from "../../../shared/playback";
import { DurationCache } from "./durationCache";
import type { SoundPlayer } from "./SoundPlayer";

// Debounce in ms for duration requests. Arrowing through the list or
// replaying right after an edit asks the host once.
const DURATION_DELAY_MS = 100;

/** A sound of an open archive. */
interface ArchiveSound {
  documentId: string;
  soundId: number;
}

/**
 * Time sounds in the background for the player bar and Details, one sound at
 * a time, and cache their durations.
 */
export class PlayerTiming {
  private readonly owner: SoundPlayer;
  readonly durations = new DurationCache();

  // The sound to time once the debounce ends. A newer sound replaces it
  // instead of queueing behind it.
  private target: ArchiveSound | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private reading = false;

  // The sound last selected in the list. Details shows its length.
  private selected: ArchiveSound | null = null;

  constructor(owner: SoundPlayer) {
    this.owner = owner;
  }

  /**
   * Return the duration in seconds that the host timed, or null while the
   * sound isn't timed or an edit made its cached duration stale.
   */
  knownDuration(documentId: string, soundId: number, selection?: PreviewSelection): number | null {
    return this.durations.get(documentId, soundId, selection) ?? null;
  }

  /**
   * Time a sound again in the background after it changed.
   *
   * A sound that waits in the player shows an ellipsis meanwhile. Pass
   * quietly to keep its old length visible instead. Starting playback cancels
   * the timing, since playback times the sound itself.
   */
  retime(documentId: string, soundId: number, quietly = false) {
    const { status } = this.owner.state;
    const active = status === "playing" || status === "loading" || status === "paused";
    if (!quietly && !active && this.holdsListed(documentId, soundId)) {
      this.owner.update({ duration: null, loop: null, timing: true });
    }

    this.schedule({ documentId, soundId });
  }

  /** Time the list's selected sound again if it is in the archive. */
  retimeSelected(documentId: string) {
    if (this.selected?.documentId === documentId) {
      this.retime(documentId, this.selected.soundId);
    }
  }

  /**
   * Get ready for the sound that the list selected: the host loads it ahead
   * of a play click, and the sound is timed once the selection settles.
   */
  prepareSound(documentId: string, soundId: number) {
    this.cancelPending();
    this.selected = { documentId, soundId };
    if (!this.owner.archives.liveDocuments.has(documentId)) {
      return;
    }

    // Loading the sound is safe while another sound plays, because the host
    // renders the playing sound's audio ahead.
    void this.owner.desktop.preparePlayback(documentId, soundId).catch(() => {});
    if (this.durations.has(documentId, soundId)) {
      return;
    }

    // Reading the host's cache is safe during playback. Timing waits for the
    // selection to settle.
    void this.readKnownDuration(documentId, soundId);

    // Playing a sound times it anyway. A sound that only waits in the player,
    // like the list's selection, still needs its length.
    const { status } = this.owner.state;
    const held = this.owner.state.documentId === documentId && this.owner.state.sound?.sound_id === soundId;
    if (status === "playing" || status === "loading" || (held && status !== "idle")) {
      return;
    }

    // The player shows an ellipsis until the waiting sound's length arrives.
    if (held) {
      this.owner.update({ timing: true });
    }

    this.schedule({ documentId, soundId });
  }

  /** Drop the sound that waits to be timed. */
  cancelPending() {
    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = null;
    this.target = null;
  }

  /**
   * Show the sound's duration if the host already knows it, like from the
   * sound finder. Reading the host's cache never times the sound.
   */
  async readKnownDuration(documentId: string, soundId: number) {
    const { desktop } = this.owner;
    if (!desktop.getKnownSoundDuration) {
      return;
    }

    const change = this.durations.changeOf(documentId);
    let duration: number | null = null;
    try {
      duration = await desktop.getKnownSoundDuration(documentId, soundId);
    } catch {
      return;
    }

    const stale = this.durations.changeOf(documentId) !== change;
    if (duration === null || stale || !this.owner.archives.liveDocuments.has(documentId)) {
      return;
    }

    this.durations.remember(documentId, soundId, duration);
    this.showDuration(documentId, soundId, this.knownDuration(documentId, soundId));
  }

  /** Forget the timing of the archive's sounds at or past count. */
  recount(documentId: string, count: number) {
    if (this.selected?.documentId === documentId && this.selected.soundId >= count) {
      this.selected = null;
    }

    if (this.target?.documentId === documentId && this.target.soundId >= count) {
      this.cancelPending();
    }
  }

  /** Forget the timing of every archive whose ID isn't in live. */
  keepOnly(live: ReadonlySet<string>) {
    if (this.target && !live.has(this.target.documentId)) {
      this.cancelPending();
    }

    if (this.selected && !live.has(this.selected.documentId)) {
      this.selected = null;
    }

    this.durations.keepOnly(live);
  }

  /** Time the sound once the debounce ends, in place of any waiting sound. */
  private schedule(sound: ArchiveSound) {
    this.cancelPending();
    this.target = sound;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.readDuration();
    }, DURATION_DELAY_MS);
  }

  private async readDuration() {
    const target = this.target;
    if (!target || this.reading) {
      return;
    }

    this.target = null;
    const { documentId, soundId } = target;

    // readKnownDuration() may have found the duration meanwhile.
    if (this.durations.has(documentId, soundId)) {
      this.showDuration(documentId, soundId, this.knownDuration(documentId, soundId));
      return;
    }

    // Timing a sequence takes the host a moment. Never do it while a sound
    // starts.
    const { status } = this.owner.state;
    if (status === "playing" || status === "loading") {
      return;
    }

    this.reading = true;
    const change = this.durations.changeOf(documentId);
    let known: number | null = null;
    try {
      const duration = await this.owner.desktop.getSoundDuration(documentId, soundId);
      if (this.durations.changeOf(documentId) !== change) {
        // The host timed the archive from before an edit, undo or redo. Time
        // the sound again unless another sound waits.
        this.target ??= target;
        return;
      }

      if (this.owner.archives.liveDocuments.has(documentId)) {
        this.durations.remember(documentId, soundId, duration);
        known = this.knownDuration(documentId, soundId);
      }
    } catch {
      // A real play reports errors. Selecting rows stays quiet.
    } finally {
      this.reading = false;
      if (this.target && !this.timer) {
        void this.readDuration();
      }
    }

    if (this.durations.changeOf(documentId) !== change) {
      return;
    }

    this.showDuration(documentId, soundId, known);
  }

  /** Show a duration that the host timed if the player holds that sound. */
  private showDuration(documentId: string, soundId: number, known: number | null) {
    const current = this.owner.state;
    const mine = this.holdsListed(documentId, soundId);
    const playing = current.status === "playing" || current.status === "loading";
    if (mine && !playing) {
      // Keep the old duration when the host had no answer.
      this.owner.update({ duration: known ?? current.duration, timing: false });
    } else if (mine && current.duration === null && known !== null) {
      // Playback started before the timing finished. Show this duration until
      // the host's playback state brings its own.
      this.owner.update({ duration: known });
    } else {
      // Notify anyway so Details picks up the cached duration.
      this.owner.update({});
    }
  }

  /**
   * Whether the player holds the sound as the list shows it: from its
   * archive, without a variation, a sequence draft or an event.
   */
  private holdsListed(documentId: string, soundId: number): boolean {
    const { documentId: held, sound, selection } = this.owner.state;
    return (
      held === documentId &&
      sound?.sound_id === soundId &&
      !selection.variation &&
      !selection.sequenceDraft &&
      !selection.eventPreview &&
      !selection.eventLive &&
      !this.owner.sequence.selectedSequence
    );
  }
}
