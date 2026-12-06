import type { SoundRow } from "../../../shared/archives";
import type { FileSearchMode, FileSearchResult, PreviewSelection } from "../../../shared/playback";
import { errorMessage } from "../../core/common";
import { PlayerArchives } from "./PlayerArchives";
import { PlayerNavigation } from "./PlayerNavigation";
import { PlayerRequests } from "./PlayerRequests";
import { PlayerTiming } from "./PlayerTiming";
import { playerHost } from "./playerHost";
import {
  cleared,
  empty,
  noOptions,
  noTracks,
  type PlaybackList,
  type PlayerDesktop,
  type PlayerState,
  type PreparedSequence,
  type SequenceTarget,
} from "./playerTypes";
import {
  applyPreviewSelection,
  loadPreviewOptions,
  preparePreviewOptions,
  receivePreviewOptions,
  samePreviewSource,
} from "./previewOptions";
import { SequencePlayback } from "./SequencePlayback";

/**
 * The window's sound player. It holds one sound, sends requests to the host
 * and mirrors the host's playback state. The host plays the audio.
 *
 * An edit, undo or redo can change a sound and how long it plays. The cached
 * durations are then timed again and the playing sound continues from its
 * position. Editors replay their own edits with replay(). The player replays
 * the sound itself after an undo or redo.
 *
 * A change can also remove the playing sound, like undoing its paste. Another
 * sound may later get its ID, so the player stops.
 */
export class SoundPlayer {
  readonly sequence = new SequencePlayback(this);
  readonly archives = new PlayerArchives(this);
  readonly navigation = new PlayerNavigation(this);
  readonly timing = new PlayerTiming(this);
  private readonly requests = new PlayerRequests(this);

  desktop: PlayerDesktop;
  state = empty;
  private listeners = new Set<() => void>();
  private unsubscribe: (() => void)[] = [];

  // Goes up whenever the held playback is replaced or stopped. Work started
  // for an older generation changes nothing when it finishes.
  generation = 0;

  // Goes up whenever the held sound's tracks and variations go stale. A late
  // answer for an older revision is dropped.
  optionsRevision = 0;

  constructor(desktop: PlayerDesktop = playerHost) {
    this.desktop = desktop;
    this.attach();

    // After a page reload the host may still be playing. Stop it.
    void desktop
      .getPlaybackState()
      .then(state => {
        if (state?.documentId && !this.state.sound && state.revision >= this.requests.revision) {
          void this.requests.request(() => this.desktop.stopPlayback().then(() => null));
        }
      })
      .catch(() => {});
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  /**
   * Return a key of the held sound and its status. A view that only marks the
   * playing sound, like the sound list, subscribes to this key and skips the
   * renders of every position update.
   */
  getActivity = () => `${this.state.documentId}/${this.state.sound?.sound_id}/${this.state.status}`;

  update(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }

  dismissLocationMessage() {
    this.update({ locateMessage: "" });
  }

  /** Load the held sound's tracks and variations if the player lacks them. */
  prepareOptions() {
    preparePreviewOptions(this);
  }

  loadOptions(): Promise<void> {
    return loadPreviewOptions(this);
  }

  /**
   * Play the held sound with the tracks and the variation that selection
   * picks. A sound that waits in the player keeps them for when it plays.
   */
  selectPlayback(selection: PreviewSelection) {
    applyPreviewSelection(this, selection);
  }

  /** Open the host's output device now so the first sound starts at once. */
  prepare() {
    void this.desktop.preparePlayback().catch(() => {});
  }

  /**
   * Play a sound from position in seconds, or cue it there when paused.
   *
   * list is the list that Next and Autoplay follow, or null for none. Leave it
   * out on a seek or a track change to keep the current list. Leave selection
   * out to keep the held sound's tracks and variation.
   */
  async play(
    documentId: string,
    sound: SoundRow,
    position = 0,
    paused = false,
    list?: PlaybackList | null,
    selection?: PreviewSelection,
  ) {
    this.navigation.cancelAudition();
    this.navigation.navigationRevision++;
    this.timing.cancelPending();

    const current = this.state;
    const sameSound = current.documentId === documentId && current.sound?.sound_id === sound.sound_id;
    const next = selection ?? (sameSound ? current.selection : {});
    const sameSource = sameSound && samePreviewSource(current.selection, next);
    const sameVariation = sameSource && next.variation === current.selection.variation;
    if (!sameSource) {
      this.optionsRevision++;
    }

    // Archive sounds keep their archive name. selectSequence() names drafts.
    if (!next.sequenceDraft) {
      if (!sameSound || !this.sequence.selectedSequence) {
        this.archives.archiveName = sound.name;
      }

      this.sequence.selectedSequence = null;
    }

    // The same variation keeps its length. A live event has none.
    const known = this.timing.knownDuration(documentId, sound.sound_id, next);
    const kept = sameVariation ? current.duration : null;
    const duration = next.eventLive ? null : (known ?? kept);

    const generation = ++this.generation;
    const patch: Partial<PlayerState> = {
      notes: "",
      noteTracks: noTracks,
      documentId,
      sound,
      position,
      duration,
      status: paused ? "paused" : "loading",
      error: "",
      missingFile: null,
      locatingFile: false,
      locateError: "",
      locateMessage: "",
      list: this.navigation.listAfterPlay(sameSound, list, next),
      loop: sameVariation ? current.loop : null,
      navigating: false,
      selection: next,
    };

    if (next.eventLive) {
      patch.looping = false;
      patch.timing = false;
    }

    if (!sameSource) {
      Object.assign(patch, noOptions);
    }

    this.update(patch);

    // A direct play or Next can come before the list's prepareSound(). Reuse a
    // duration that the host already knows without timing the sound or
    // delaying the play request.
    const plain = !next.variation && !next.sequenceDraft && !next.eventPreview && !next.eventLive;
    if (duration === null && plain) {
      void this.timing.readKnownDuration(documentId, sound.sound_id);
    }

    await this.requests.request(
      () => this.desktop.playSound(documentId, sound.sound_id, position, this.state.looping, next, paused),
      generation,
    );
  }

  /**
   * Show a sound in the player without playing it, like the list's selection.
   * Play then starts it from the beginning.
   *
   * A sound that plays stays in the player. So does a paused one unless
   * overPaused is true. list is the list that Next and Autoplay follow.
   */
  cue(documentId: string, sound: SoundRow, list: PlaybackList, overPaused: boolean) {
    const { status } = this.state;
    if (status === "loading" || status === "playing" || (status === "paused" && !overPaused)) {
      return;
    }

    // The sound is there already, like after it ended. Keep what it shows.
    const held = this.state.documentId === documentId && this.state.sound?.sound_id === sound.sound_id;
    if (held && status !== "paused" && !this.sequence.selectedSequence) {
      this.update({ list: { ...list } });
      return;
    }

    this.sequence.selectedSequence = null;
    this.archives.archiveName = sound.name;
    this.navigation.navigationRevision++;
    this.optionsRevision++;
    this.halt();
    this.update({
      ...cleared(this.state),
      documentId,
      sound,
      duration: this.timing.knownDuration(documentId, sound.sound_id),
      list: { ...list },
    });
  }

  /**
   * Play or pause the held sound. Pass a sound that the player doesn't hold
   * to play that sound instead. Pass list to follow that list from now on.
   */
  toggle(documentId?: string, sound?: SoundRow, list?: PlaybackList) {
    const other = documentId !== this.state.documentId || sound?.sound_id !== this.state.sound?.sound_id;
    if (documentId && sound && other) {
      void this.play(documentId, sound, 0, false, list);
      return;
    }

    if (list) {
      this.update({ list: { ...list } });
    }

    const { status } = this.state;
    if (status === "playing" || status === "loading") {
      this.update({ status: "paused" });
      void this.requests.hold(() => this.desktop.pausePlayback()).catch(() => {});
      return;
    }

    if (status === "paused") {
      this.update({ status: "loading" });
      void this.requests.hold(() => this.desktop.resumePlayback()).catch(() => {});
      return;
    }

    // A live event's token stands for one running Alto event. Play can't
    // start it again.
    const current = this.state;
    if (!current.documentId || !current.sound || current.selection.eventLive) {
      return;
    }

    if (this.sequence.selectedSequence) {
      void this.sequence.playSelectedSequence();
    } else {
      void this.play(current.documentId, current.sound);
    }
  }

  /**
   * Play the held sound from position in seconds. A sound that was paused or
   * had ended stays paused there.
   */
  seek(position: number) {
    const { documentId, sound, duration, status, selection } = this.state;
    if (!documentId || !sound || duration === null || selection.eventLive || !Number.isFinite(position)) {
      return;
    }

    const target = Math.max(0, Math.min(position, duration));
    void this.play(documentId, sound, target, status === "paused" || status === "ended");
  }

  /**
   * Forget what the player knows about a sound after an edit changed it.
   *
   * The archive's cached durations go too, since other sounds can change with
   * it, like the sounds that share its wave. The sound is then timed again
   * while the player bar shows an ellipsis. replay() also restarts the sound.
   */
  invalidateSound(documentId: string, soundId: number) {
    this.archives.invalidateSound(documentId, soundId);
  }

  /** Invalidate a sound after an edit and restart it in place if it plays. */
  replay(documentId: string, soundId: number) {
    this.archives.replay(documentId, soundId);
  }

  /**
   * Stop playback and empty the player. Autoplay, Play on select and Loop
   * stay as they are.
   */
  stop() {
    this.navigation.cancelAudition();
    this.sequence.selectedSequence = null;
    this.archives.archiveName = null;
    this.navigation.navigationRevision++;
    this.optionsRevision++;
    this.halt();
    this.update(cleared(this.state));
  }

  /**
   * Subscribe to the host's playback states, preview options and archive
   * changes. Calling attach() again does nothing until dispose(). A disposed
   * player can attach again, since StrictMode remounts the app with the same
   * player in dev.
   */
  attach() {
    if (this.unsubscribe.length) {
      return;
    }

    this.unsubscribe.push(
      this.desktop.onPlaybackState(this.requests.receive),
      this.desktop.onPreviewOptions(update => receivePreviewOptions(this, update)),
      this.desktop.onArchiveChange(this.archives.archiveChanged),
    );

    // Test hosts may not implement onSoundRowsChanged.
    if (this.desktop.onSoundRowsChanged) {
      this.unsubscribe.push(this.desktop.onSoundRowsChanged(this.archives.rowsChanged));
    }
  }

  /** Stop playback, forget every archive and unsubscribe from the host. */
  dispose() {
    this.timing.cancelPending();
    this.timing.durations.clear();
    this.archives.clear();
    this.stop();
    this.unsubscribe.forEach(unsubscribe => unsubscribe());
    this.unsubscribe = [];
  }

  /** Stop the host's playback and start a new generation of requests. */
  halt() {
    this.generation++;
    const { status } = this.state;
    if (status !== "idle" && status !== "error" && status !== "ended") {
      void this.requests.request(() => this.desktop.stopPlayback().then(() => null));
    }
  }

  /** Show the error in the player and stop the host's playback. */
  fail(error: unknown) {
    this.navigation.navigationRevision++;
    this.halt();
    this.update({
      notes: "",
      noteTracks: noTracks,
      status: "error",
      error: errorMessage(error),
      navigating: false,
      unsupported: false,
      missingFile: null,
      locatingFile: false,
      locateError: "",
    });
  }

  /**
   * Return a sound's host-timed length in seconds, or null while unknown.
   * Pass selection for the length of a variation or of picked tracks.
   */
  knownDuration(documentId: string, soundId: number, selection?: PreviewSelection): number | null {
    return this.timing.knownDuration(documentId, soundId, selection);
  }

  prepareSound(documentId: string, soundId: number) {
    this.timing.prepareSound(documentId, soundId);
  }

  canSkip(direction: -1 | 1): boolean {
    return this.navigation.canSkip(direction);
  }

  skip(direction: -1 | 1): Promise<void> {
    return this.navigation.skip(direction);
  }

  setAutoplay(enabled: boolean) {
    this.navigation.setAutoplay(enabled);
  }

  setPlayOnSelect(enabled: boolean) {
    this.navigation.setPlayOnSelect(enabled);
  }

  /** Play a sound just selected in the list while Play on select is on. */
  audition(documentId: string, sound: SoundRow, list: PlaybackList) {
    this.navigation.audition(documentId, sound, list);
  }

  setLoop(enabled: boolean) {
    this.navigation.setLoop(enabled);
  }

  archiveSound(): SoundRow | null {
    return this.archives.archiveSound();
  }

  findFiles(documentId: string, storedPath: string | null, mode: FileSearchMode): Promise<FileSearchResult> {
    return this.archives.findFiles(documentId, storedPath, mode);
  }

  recount(documentId: string, count: number) {
    this.archives.recount(documentId, count);
  }

  locateFile(mode: FileSearchMode = "file"): Promise<void> {
    return this.archives.locateFile(mode);
  }

  retain(ids: string[]) {
    this.archives.retain(ids);
  }

  borrow(id: string): () => void {
    return this.archives.borrow(id);
  }

  selectSequence(
    documentId: string,
    sound: SoundRow,
    prepare: () => Promise<PreparedSequence>,
    target?: SequenceTarget,
  ) {
    this.sequence.selectSequence(documentId, sound, prepare, target);
  }

  playSelectedSequence(position = 0, tracks?: number[]): Promise<void> {
    return this.sequence.playSelectedSequence(position, tracks);
  }
}
