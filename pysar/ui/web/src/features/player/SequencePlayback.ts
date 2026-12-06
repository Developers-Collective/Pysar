import type { SoundRow } from "../../../shared/archives";
import { cleared, noTracks, type PreparedSequence, type SequenceTarget } from "./playerTypes";
import type { SoundPlayer } from "./SoundPlayer";

/** The sequence editor's sound as the player holds it. */
interface SelectedSequence {
  /** Build the draft to play. The player calls it on every play. */
  prepare(): Promise<PreparedSequence>;

  /** The label in the sequence's code that the draft plays from. */
  focusLabel?: string;
}

/**
 * Hold the sequence editor's sound in the player. The editor's draft is built
 * only when the sound plays.
 */
export class SequencePlayback {
  private readonly owner: SoundPlayer;

  /** The sequence editor's sound that the player holds, or null. */
  selectedSequence: SelectedSequence | null = null;

  constructor(owner: SoundPlayer) {
    this.owner = owner;
  }

  /**
   * Hold the sequence editor's sound without playing it. sound carries the
   * name that the editor shows. prepare builds the draft when the sound plays.
   *
   * When target asks to preserve playback and the player already plays the
   * sound from target's label, the sound keeps playing and only prepare
   * changes.
   */
  selectSequence(
    documentId: string,
    sound: SoundRow,
    prepare: () => Promise<PreparedSequence>,
    target?: SequenceTarget,
  ) {
    const { state } = this.owner;
    const sameSound = state.documentId === documentId && state.sound?.sound_id === sound.sound_id;
    const started = ["loading", "playing", "paused", "ended"].includes(state.status);
    if (target?.preservePlayback && sameSound && started && this.playsFrom(target)) {
      // Opening the editor must not restart the sound. Only the draft's
      // builder changes.
      if (this.selectedSequence) {
        this.selectedSequence.prepare = prepare;
      }

      if (target.archiveName !== undefined) {
        this.owner.archives.archiveName = target.archiveName;
      }

      return;
    }

    this.owner.navigation.navigationRevision++;
    this.owner.optionsRevision++;
    this.owner.timing.cancelPending();
    this.owner.halt();
    if (target?.archiveName !== undefined) {
      this.owner.archives.archiveName = target.archiveName;
    } else if (!sameSound) {
      this.owner.archives.archiveName = null;
    }

    this.selectedSequence = { prepare, focusLabel: target?.focusLabel };

    // The draft plays, so the archive sound's empty state and track count
    // don't apply.
    this.owner.update({
      ...cleared(this.owner.state),
      documentId,
      sound: { ...sound, empty: null, states: undefined, tracks: undefined },
    });
  }

  /**
   * Build the held draft and play it from position in seconds, like where the
   * score was clicked. Pass tracks to hear only those tracks.
   */
  async playSelectedSequence(position = 0, tracks?: number[]) {
    const target = this.selectedSequence;
    const { documentId, sound, status } = this.owner.state;
    if (!target || !documentId || !sound) {
      return;
    }

    const generation = ++this.owner.generation;
    const paused = status === "paused";
    this.owner.update({ status: "loading", notes: "", noteTracks: noTracks, position, duration: null, error: "" });
    try {
      const prepared = await target.prepare();
      if (generation !== this.owner.generation || target !== this.selectedSequence) {
        return;
      }

      const selection = tracks?.length ? { ...prepared.selection, tracks } : prepared.selection;
      await this.owner.play(documentId, { ...sound, name: prepared.name }, position, paused, undefined, selection);
    } catch (error) {
      if (generation === this.owner.generation) {
        this.owner.fail(error);
      }
    }
  }

  /** Whether the held sound plays from the label that target focuses. */
  private playsFrom(target: SequenceTarget): boolean {
    const draft = this.owner.state.selection.sequenceDraft || this.selectedSequence;
    if (draft) {
      return this.selectedSequence?.focusLabel === target.focusLabel;
    }

    // The archive's own sound plays from its entry label.
    return target.archiveEntry;
  }
}
