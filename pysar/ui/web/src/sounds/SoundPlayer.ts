import type { ArchiveChange, SoundRow } from "../../shared/archives";
import type { Desktop } from "../../shared/desktop";
import type { MissingStream, PlaybackState, PreviewLoop, PreviewNoteTrack, PreviewOptions, PreviewOptionsUpdate, PreviewSelection, StreamLocationMode, StreamLocationResult } from "../../shared/playback";
import { errorMessage } from "../common";
import { DurationCache } from "./durationCache";
import { rowNow } from "./soundPresence";

export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "ended" | "error";
export interface PlaybackList { query: string; types?: number; index: number; total?: number }
export interface PlayerState {
  notes: string;
  noteTracks: readonly PreviewNoteTrack[];
  documentId: string | null;
  sound: SoundRow | null;
  status: PlayerStatus;
  position: number;
  duration: number | null;
  /** The host is still timing the sound, shortly after it starts */
  timing: boolean;
  error: string;
  /** pysar_core refused the sound with UnsupportedError. Shown quietly, not as a failure. */
  unsupported?: boolean;
  missingStream: MissingStream | null;
  locatingStream: boolean;
  locateError: string;
  locateMessage: string;
  autoplay: boolean;
  looping: boolean;
  loop: PreviewLoop | null;
  list: PlaybackList | null;
  navigating: boolean;
  selection: PreviewSelection;
  options: PreviewOptions | null;
  optionsLoading: boolean;
  optionsError: string;
}
const noTracks: readonly PreviewNoteTrack[] = [];
const empty: PlayerState = { notes: "", noteTracks: noTracks, documentId: null, sound: null, status: "idle", position: 0, duration: null, timing: false, error: "", autoplay: false, looping: false, loop: null, list: null, navigating: false,
  selection: {}, options: null, optionsLoading: false, optionsError: "", missingStream: null, locatingStream: false, locateError: "", locateMessage: "" };

type PlayerDesktop = Pick<Desktop, "playSound" | "pausePlayback" | "resumePlayback" | "stopPlayback" | "setPlaybackLoop" | "getPlaybackState" | "onPlaybackState" |
  "preparePlayback" | "getSoundDuration" | "getSoundPage" | "getSoundRow" | "getPreviewOptions" | "onPreviewOptions" | "locatePreviewStream" | "onArchiveChange">
  & Partial<Pick<Desktop, "onSoundRowsChanged" | "getKnownSoundDuration">>;

/** The window's sound player. Python does the actual playback (pysar/ui/playback/previews.py).
    This class sends requests and mirrors the host's state. The list subscribes only to
    identity and status.

    An edit, undo or redo can change how a sound sounds and how long it plays. The archive's
    cached durations are dropped and refetched in the background. The playing sound continues
    from its position with the new data. Editors replay their own edits (invalidateSound()),
    while undo and redo replay here. Next and Autoplay skip empty sounds (SoundRow.empty).

    A change can also remove the sound, like undoing the paste that added it. A later paste can
    then put another sound at its index. The player drops the sound as if stopped. See
    soundPresence.ts for the rules, and recount() and refreshRow() here. */
// How long a request waits for the host before the player moves on without the answer.
const REQUEST_WAIT_MS = 4000;
// Debounce for duration requests, so arrowing through the list or edit-then-replay asks once.
const DURATION_DELAY_MS = 100;
// Rows per lookahead page when Next and Autoplay skip empty sounds.
const SKIP_PAGE = 32;
const SKIP_PAGES = 8;

/** The call's result, or "late" after REQUEST_WAIT_MS */
function inTime<T>(call: Promise<T>): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">(resolve => { timer = setTimeout(() => resolve("late"), REQUEST_WAIT_MS); });
  return Promise.race([call, late]).finally(() => clearTimeout(timer));
}

export class SoundPlayer {
  private state = empty;
  private selectedSequence: { focusLabel?: string; prepare(): Promise<{ selection: PreviewSelection; name: string }> } | null = null;
  /** Selects the sequence editor's sound. sound carries the editor's display name and prepare
      resolves the draft when played. archiveName is the sound's name in its archive. */
  selectSequence(documentId: string, sound: SoundRow, prepare: () => Promise<{ selection: PreviewSelection; name: string }>,
    target?: { focusLabel: string; archiveEntry: boolean; preservePlayback: boolean; archiveName?: string }) {
    const sameSound = this.state.documentId === documentId && this.state.sound?.sound_id === sound.sound_id;
    if (target?.preservePlayback && sameSound && ['loading', 'playing', 'paused', 'ended'].includes(this.state.status) &&
        (this.state.selection.sequenceDraft || this.selectedSequence
          ? this.selectedSequence?.focusLabel === target.focusLabel : target.archiveEntry)) {
      // Entering the editor must not restart the sound. Swap the draft resolver without
      // changing identity.
      if (this.selectedSequence) this.selectedSequence.prepare = prepare;
      if (target.archiveName !== undefined) this.archiveName = target.archiveName;
      return;
    }
    this.navigationRevision++; this.optionsRevision++; this.cancelDurationPreparation(); this.halt();
    this.archiveName = target?.archiveName ?? (sameSound ? this.archiveName : null);
    this.selectedSequence = { prepare, focusLabel: target?.focusLabel };
    // The draft plays, so the archive sound's empty state and track count don't apply.
    this.update({ ...empty, documentId, sound: { ...sound, empty: null, states: undefined, tracks: undefined }, looping: this.state.looping, autoplay: this.state.autoplay });
  }
  /** Plays the selected sequence from position, like where the score was clicked. tracks limits
      which tracks are heard. */
  async playSelectedSequence(position = 0, tracks?: number[]) {
    const target = this.selectedSequence, { documentId, sound } = this.state;
    if (!target || !documentId || !sound) return;
    const generation = ++this.generation;
    const paused = this.state.status === "paused";
    this.update({ status: 'loading', notes: '', noteTracks: noTracks, position, duration: null, error: '' });
    try {
      const prepared = await target.prepare();
      if (generation !== this.generation || target !== this.selectedSequence) return;
      const selection = tracks?.length ? { ...prepared.selection, tracks } : prepared.selection;
      await this.play(documentId, { ...sound, name: prepared.name }, position, paused, undefined, selection);
    } catch (error) { if (generation === this.generation) this.fail(error); }
  }
  private listeners = new Set<() => void>();
  // The host answers every play, seek and stop with a revision. States from older revisions are
  // stale. While a request is in flight the newest state waits for its answer.
  private revision = 0;
  private requests = 0;
  private latest: PlaybackState | null = null;
  private generation = 0;
  // Archives the player may play: the window's tabs (retain()) plus borrowed ones with their
  // borrow counts (borrow()).
  private liveDocuments = new Set<string>();
  private retained = new Set<string>();
  private borrowed = new Map<string, number>();
  private durations = new DurationCache();
  private durationTarget: { documentId: string; soundId: number } | null = null;
  private durationTimer: ReturnType<typeof setTimeout> | null = null;
  private durationReading = false;
  // The last list selection. The inspector shows its length.
  private prepared: { documentId: string; soundId: number } | null = null;
  // The held sound's name in its archive. state.sound.name can carry the sequence editor's label
  // and "Draft". A different name at the index after a change means another sound. null when
  // unknown.
  private archiveName: string | null = null;
  private autoplayRevision = 0;
  private navigationRevision = 0;
  private optionsRevision = 0;
  private unsubscribe: (() => void)[] = [];

  private desktop: PlayerDesktop;
  constructor(desktop: PlayerDesktop) {
    this.desktop = desktop;
    this.attach();
    // After a page reload the host may still be playing. Stop it.
    void desktop.getPlaybackState().then(state => {
      if (state?.documentId && !this.state.sound && state.revision >= this.revision) void this.request(() => this.desktop.stopPlayback().then(() => null));
    }).catch(() => {});
  }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getSnapshot = () => this.state;
  getActivity = () => `${this.state.documentId}/${this.state.sound?.sound_id}/${this.state.status}`;
  private update(patch: Partial<PlayerState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }

  dismissLocationMessage() { this.update({ locateMessage: "" }); }

  /** The held sound with its archive name, not the sequence editor's draft name. Used by the
      player bar's Show in list. */
  archiveSound(): SoundRow | null {
    const { sound } = this.state;
    return (this.state.selection.eventPreview || this.state.selection.eventLive) ? null : sound && { ...sound, name: this.archiveName ?? sound.name };
  }

  /** Asks the host to locate a missing stream file, or all of them in a folder (soundId null).
      Finding any drops the archive's cached durations since sounds can share a file. */
  async findStreams(documentId: string, soundId: number | null, mode: StreamLocationMode): Promise<StreamLocationResult> {
    const result = await this.desktop.locatePreviewStream(documentId, soundId, mode);
    if (result === true || (result && "matched" in result && result.matched > 0)) this.durations.forget(documentId);
    return result;
  }

  /** The host-timed duration, or null until timed (also after an edit until retimed) */
  knownDuration(documentId: string, soundId: number): number | null {
    return this.durations.get(documentId, soundId) ?? null;
  }

  private archiveChanged = (change: ArchiveChange) => {
    if (!this.liveDocuments.has(change.id)) return;
    this.durations.forget(change.id);
    if (this.state.documentId === change.id && (this.state.selection.eventPreview || this.state.selection.eventLive)) { this.stop(); return; }
    const { documentId, sound } = this.state;
    if (documentId !== change.id || !sound) {
      if (this.prepared?.documentId === change.id) this.retime(change.id, this.prepared.soundId);
      return;
    }
    void this.follow(change, sound.sound_id);
  };

  /** After an archive change, drops the held sound if it's gone. Otherwise continues it with
      the new data. */
  private async follow(change: ArchiveChange, soundId: number) {
    const generation = this.generation;
    // If it was replayed meanwhile it already uses the new data.
    if (!await this.refreshRow(change.id, soundId) || generation !== this.generation) return;
    const { sound, status, position, selection, list } = this.state;
    if (!sound) return;
    // Edits are replayed by the editor (invalidateSound()). Undo and redo replay here from the
    // current position.
    if (change.action !== "edit" && (status === "playing" || status === "paused" || status === "loading")) {
      this.optionsRevision++;
      this.update({ duration: null, loop: null, options: null, optionsLoading: false, optionsError: "" });
      void this.play(change.id, sound, position, status === "paused", list ?? undefined, selection);
    } else if (status !== "playing" && status !== "loading" && status !== "paused") {
      // Probably as long as before, so keep showing that until it's retimed. Edits of the sound
      // itself are retimed from scratch (invalidateSound()).
      this.retime(change.id, sound.sound_id, true);
    }
  }

  /** Drops the held sound if it's past the archive's new count (ArchiveSummary.sound_count),
      like after undoing the paste that added it. */
  recount(documentId: string, count: number) {
    const { documentId: current, sound } = this.state;
    if (current === documentId && sound && sound.sound_id >= count) this.stop();
    if (this.prepared?.documentId === documentId && this.prepared.soundId >= count) this.prepared = null;
    if (this.durationTarget?.documentId === documentId && this.durationTarget.soundId >= count) this.cancelDurationPreparation();
  }

  /** Retimes a sound in the background for the player bar or inspector. The bar shows "…"
      meanwhile, or the old length with quietly. play() cancels this since playing times the
      sound anyway. */
  private retime(documentId: string, soundId: number, quietly = false) {
    const { documentId: current, sound, status, selection } = this.state;
    if (!quietly && current === documentId && sound?.sound_id === soundId && status !== "playing" && status !== "loading" && status !== "paused"
        && !selection.variation && !selection.sequenceDraft && !this.selectedSequence) {
      this.update({ duration: null, loop: null, timing: true });
    }
    this.cancelDurationPreparation();
    this.durationTarget = { documentId, soundId };
    this.durationTimer = setTimeout(() => {
      this.durationTimer = null;
      void this.readDuration();
    }, DURATION_DELAY_MS);
  }

  /** Refetches the held sound's row for its empty flag, states (SoundRow.states) and track count.

      @returns false when the sound was dropped as gone or replaced (soundPresence.ts), or when
        the player holds another sound by then. */
  private async refreshRow(documentId: string, soundId: number): Promise<boolean> {
    if (this.state.selection.eventPreview || this.state.selection.eventLive) return true;
    const name = this.archiveName;
    const row = await rowNow((id, index) => this.desktop.getSoundRow(id, index), documentId, soundId);
    const { sound } = this.state;
    if (this.state.documentId !== documentId || sound?.sound_id !== soundId) return false;
    // Unless it was replayed meanwhile as the sound now at that index.
    if (row === null || (row && name !== null && this.archiveName === name && row.name !== name)) {
      this.stop();
      return false;
    }
    // A sequence draft plays its own data, not the archive's. Keep the old state when the host
    // couldn't answer.
    if (!row || this.selectedSequence || this.state.selection.sequenceDraft) return true;
    if ((row.empty ?? null) !== (sound.empty ?? null) || JSON.stringify(row.states ?? {}) !== JSON.stringify(sound.states ?? {})
        || (row.tracks ?? null) !== (sound.tracks ?? null))
      this.update({ sound: { ...sound, empty: row.empty ?? null, states: row.states, tracks: row.tracks ?? null } });
    return true;
  }

  /** Handles desktop.onSoundRowsChanged for the held sound */
  private rowsChanged = (change: { id: string }) => {
    const { documentId, sound } = this.state;
    if (documentId === change.id && sound && this.liveDocuments.has(change.id)) void this.refreshRow(change.id, sound.sound_id);
  };

  async locateStream(mode: StreamLocationMode = "file") {
    const { documentId, sound, missingStream, locatingStream } = this.state;
    if (!documentId || !sound || !missingStream || locatingStream) return;
    const generation = this.generation;
    this.update({ locatingStream: true, locateError: "", locateMessage: "" });
    try {
      const result = await this.findStreams(documentId, sound.sound_id, mode);
      const folder = result && result !== true && "matched" in result ? result : null;
      if (generation !== this.generation) return;
      const message = folder ? `Found ${folder.matched} of ${folder.total} missing stream files in the folder and its subfolders.` +
        (folder.ambiguous ? ` ${folder.ambiguous} fit several files of the same name: locate those one by one.` : "") : "";
      if (result === true || folder?.currentResolved) {
        this.optionsRevision++;
        this.update({ duration: null, options: null, optionsLoading: false, optionsError: "" });
        const playback = this.play(documentId, sound, 0, false, undefined, {});
        this.update({ locateMessage: message });
        await playback;
      } else if (folder) this.update({ locateMessage: message, locateError: "Stream file not found. Search another folder or locate the file." });
      else if (result && "error" in result) this.update({ locateError: result.error });
    } catch (error) {
      if (generation === this.generation) this.update({ locateError: errorMessage(error) });
    } finally {
      if (generation === this.generation) this.update({ locatingStream: false });
    }
  }

  prepareOptions() {
    const { sound, status, options, optionsLoading, optionsError } = this.state;
    if (this.state.selection.eventPreview || this.state.selection.eventLive || !sound || (sound.sound_type !== "SEQ" && sound.sound_type !== "STRM") || options || optionsLoading || optionsError) return;
    // Only once the sound plays. The host computes the choices meanwhile and pushes slow ones
    // later (receiveOptions).
    if (status === "playing" || status === "paused" || status === "ended") void this.loadOptions();
  }

  async loadOptions() {
    const { documentId, sound, options, optionsLoading, selection } = this.state;
    if (!documentId || !sound || (selection.eventPreview || selection.eventLive) || options || optionsLoading) return;
    const revision = this.optionsRevision;
    this.update({ optionsLoading: true, optionsError: "" });
    try {
      // A sequence draft has the tracks and variations of its own code.
      const result = await this.desktop.getPreviewOptions(documentId, sound.sound_id, selection.sequenceDraft);
      if (revision === this.optionsRevision) this.update({ options: result, optionsLoading: false });
    } catch (error) {
      if (revision === this.optionsRevision) this.update({ optionsLoading: false, optionsError: errorMessage(error) });
    }
  }

  private receiveOptions = (update: PreviewOptionsUpdate) => {
    const { documentId, sound, selection } = this.state;
    if (!(selection.eventPreview || selection.eventLive) && update.documentId === documentId && update.soundId === sound?.sound_id && update.sequenceDraft === selection.sequenceDraft) {
      this.update({ options: update.options, optionsLoading: false, optionsError: "" });
    }
  };

  selectPlayback(selection: PreviewSelection) {
    const { documentId, sound, options } = this.state;
    if (!documentId || !sound || !options) return;
    if (selection.tracks && (!selection.tracks.length ||
        selection.tracks.some(id => !options.tracks.some(track => track.id === id)))) return;
    if (selection.variation && !options.variations.some(variation => variation.id === selection.variation)) return;
    if (JSON.stringify(selection) === JSON.stringify(this.state.selection)) return;
    // Tracks share a timeline, so changing them keeps the position. Another variation can take
    // another course, so it restarts.
    const finished = this.state.status === "ended" || this.state.status === "error";
    const sameVariation = selection.variation === this.state.selection.variation;
    void this.play(documentId, sound, sameVariation && !finished ? this.state.position : 0,
      this.state.status === "paused", undefined, selection);
  }

  setAutoplay(enabled: boolean) {
    this.autoplayRevision++;
    const disableLoop = enabled && this.state.looping;
    this.update({ autoplay: enabled, ...(disableLoop ? { looping: false } : {}) });
    if (disableLoop) void this.desktop.setPlaybackLoop(false).catch(() => {});
  }

  setLoop(enabled: boolean) {
    if (this.state.selection.eventLive || enabled === this.state.looping) return;
    this.autoplayRevision++;
    this.update({ looping: enabled, ...(enabled ? { autoplay: false } : {}) });
    // Applies to the playing sound at once. With Loop off it ends after the current pass.
    void this.desktop.setPlaybackLoop(enabled).catch(() => {});
  }

  private async playNext(completed: PlayerState, generation: number) {
    if (!completed.autoplay || completed.looping || completed.navigating || !completed.documentId || !completed.list ||
        completed.list.index + 1 >= (completed.list.total ?? Infinity)) return;
    const revision = this.autoplayRevision;
    const current = () => generation === this.generation && revision === this.autoplayRevision && this.state.autoplay && !this.state.looping;
    try {
      // Keep only a cursor into the source list and its filter. Fetch a few rows at completion
      // instead of building a playlist.
      const found = await this.playable(completed.documentId, completed.list, completed.list.index + 1, 1);
      if (!current()) return;
      if (found?.row) await this.play(completed.documentId, found.row, 0, false, { ...completed.list, index: found.index, total: found.total });
    } catch (error) {
      if (current()) this.fail(error);
    }
  }

  /** The first non-empty sound from index in direction, with its index and the list total.

      @returns No row when the lookahead or the list runs out. null when the archive is gone. */
  private async playable(documentId: string, list: PlaybackList, index: number, direction: -1 | 1) {
    let total = list.total ?? Infinity;
    for (let page = 0; page < SKIP_PAGES && index >= 0 && index < total; page++) {
      const offset = direction > 0 ? index : Math.max(0, index - SKIP_PAGE + 1);
      const found = await this.desktop.getSoundPage(documentId, offset, direction > 0 ? SKIP_PAGE : index - offset + 1, list.query, list.types ?? 7);
      if (!found) return null;
      total = found.total;
      const rows = found.rows.map((row, at) => ({ row, index: offset + at }));
      const next = (direction > 0 ? rows : rows.reverse()).find(each => !each.row.empty);
      if (next) return { ...next, total };
      if (!found.rows.length) break;
      index = direction > 0 ? offset + found.rows.length : offset - 1;
    }
    return { row: null, index, total };
  }

  canSkip(direction: -1 | 1): boolean {
    const { documentId, sound, list, navigating } = this.state;
    if (!documentId || !sound || !list || navigating) return false;
    const index = list.index + direction;
    return index >= 0 && index < (list.total ?? Infinity);
  }

  async skip(direction: -1 | 1) {
    const { documentId, list } = this.state;
    if (!documentId || !list || !this.canSkip(direction)) return;
    const index = list.index + direction;
    const revision = ++this.navigationRevision;
    // A manual skip overrides a pending autoplay lookup. One row request at a time keeps
    // repeated clicks bounded.
    this.autoplayRevision++;
    this.update({ navigating: true });
    try {
      const found = await this.playable(documentId, list, index, direction);
      if (revision !== this.navigationRevision) return;
      if (found?.row) {
        await this.play(documentId, found.row, 0, this.state.status === "paused", { ...list, index: found.index, total: found.total });
      } else if (found && Number.isFinite(found.total)) {
        this.update({ list: { ...list, total: found.total } });
      }
    } catch (error) {
      if (revision === this.navigationRevision) this.fail(error);
    } finally {
      if (revision === this.navigationRevision) this.update({ navigating: false });
    }
  }

  /** Opens the host's output device early so the first sound starts at once */
  prepare() {
    void this.desktop.preparePlayback().catch(() => {});
  }

  prepareSound(documentId: string, soundId: number) {
    this.cancelDurationPreparation();
    this.prepared = { documentId, soundId };
    // The host preloads the selected sound before its play click. It's safe while another
    // sound plays because that one's audio is rendered ahead.
    if (this.liveDocuments.has(documentId)) void this.desktop.preparePlayback(documentId, soundId).catch(() => {});
    if (this.durations.has(documentId, soundId) || !this.liveDocuments.has(documentId)) return;
    // Show durations the host already knows (like from the sound finder) at once. Timing waits
    // for the selection to settle. Reading the cache is safe during playback.
    if (this.desktop.getKnownSoundDuration) void this.readKnownDuration(documentId, soundId);
    if (this.state.status === "playing" || this.state.status === "loading" ||
        (this.state.documentId === documentId && this.state.sound?.sound_id === soundId)) return;
    this.durationTarget = { documentId, soundId };
    // Rapid keyboard navigation replaces the target instead of queueing every row.
    this.durationTimer = setTimeout(() => {
      this.durationTimer = null;
      void this.readDuration();
    }, DURATION_DELAY_MS);
  }

  private cancelDurationPreparation() {
    if (this.durationTimer) clearTimeout(this.durationTimer);
    this.durationTimer = null;
    this.durationTarget = null;
  }

  private async readKnownDuration(documentId: string, soundId: number) {
    const change = this.durations.changeOf(documentId);
    let duration: number | null = null;
    try {
      duration = await this.desktop.getKnownSoundDuration!(documentId, soundId);
    } catch { return; }
    if (duration === null || this.durations.changeOf(documentId) !== change || !this.liveDocuments.has(documentId)) return;
    this.durations.remember(documentId, soundId, duration);
    this.showDuration(documentId, soundId, this.knownDuration(documentId, soundId));
  }

  private async readDuration() {
    if (!this.durationTarget || this.durationReading) return;
    // Already known via readKnownDuration().
    if (this.durations.has(this.durationTarget.documentId, this.durationTarget.soundId)) {
      this.durationTarget = null;
      return;
    }
    // Timing a sequence takes the host a moment. Never do it while a sound starts.
    if (this.state.status === "playing" || this.state.status === "loading") {
      this.durationTarget = null;
      return;
    }
    const target = this.durationTarget;
    this.durationTarget = null;
    this.durationReading = true;
    const change = this.durations.changeOf(target.documentId);
    let known: number | null = null;
    try {
      const duration = await this.desktop.getSoundDuration(target.documentId, target.soundId);
      if (this.durations.changeOf(target.documentId) !== change) {
        // Timed against the archive before an edit, undo or redo. Retime unless another target
        // is pending.
        this.durationTarget ??= target;
        return;
      }
      if (this.liveDocuments.has(target.documentId)) {
        this.durations.remember(target.documentId, target.soundId, duration);
        known = this.knownDuration(target.documentId, target.soundId);
      }
    } catch { /* A real play attempt reports errors. Selecting rows stays quiet. */ }
    finally {
      this.durationReading = false;
      if (this.durationTarget && !this.durationTimer) void this.readDuration();
    }
    if (this.durations.changeOf(target.documentId) !== change) return;
    this.showDuration(target.documentId, target.soundId, known);
  }

  private showDuration(documentId: string, soundId: number, known: number | null) {
    const current = this.state;
    const mine = current.documentId === documentId && current.sound?.sound_id === soundId &&
      !current.selection.variation && !current.selection.sequenceDraft && !current.selection.eventPreview && !current.selection.eventLive && !this.selectedSequence;
    const playing = current.status === "playing" || current.status === "loading";
    // Prefer the host's answer, else keep the old duration.
    if (mine && !playing) this.update({ duration: known ?? current.duration, timing: false });
    // Started playing before the host's playback timing arrived. Show this length now and let
    // apply() replace it.
    else if (mine && current.duration === null && known !== null) this.update({ duration: known });
    // Notify so the inspector's transport picks up the cached duration.
    else this.update({});
  }

  /** Plays a sound from position, or cues it there when paused.

      @param list The source list for Next and Autoplay. null for none. undefined keeps the
        current list when it's the same sound (a track change or seek). */
  async play(documentId: string, sound: SoundRow, position = 0, paused = false, list?: PlaybackList | null, selection?: PreviewSelection) {
    this.navigationRevision++;
    this.cancelDurationPreparation();
    const sameSound = this.state.documentId === documentId && this.state.sound?.sound_id === sound.sound_id;
    if (!sameSound) this.optionsRevision++;
    const nextSelection = selection ?? (sameSound ? this.state.selection : {});
    // Archive sounds keep their archive name. Drafts are named by selectSequence().
    if (!nextSelection.sequenceDraft && (!sameSound || !this.selectedSequence)) this.archiveName = sound.name;
    if (!nextSelection.sequenceDraft) this.selectedSequence = null;
    const sameVariation = sameSound && nextSelection.variation === this.state.selection.variation && nextSelection.sequenceDraft === this.state.selection.sequenceDraft && nextSelection.eventPreview === this.state.selection.eventPreview && nextSelection.eventLive === this.state.selection.eventLive;
    const sameSource = sameSound && nextSelection.sequenceDraft === this.state.selection.sequenceDraft && nextSelection.eventPreview === this.state.selection.eventPreview && nextSelection.eventLive === this.state.selection.eventLive;
    if (sameSound && !sameSource) this.optionsRevision++;
    const playbackList = nextSelection.sequenceDraft || (nextSelection.eventPreview || nextSelection.eventLive) || list === null ? null : list ? { ...list } : sameSound ? this.state.list : null;
    const duration = nextSelection.eventLive ? null : this.durations.get(documentId, sound.sound_id, nextSelection) ?? (sameVariation ? this.state.duration : null);
    const generation = ++this.generation;
    this.update({ notes: "", noteTracks: noTracks, documentId, sound, position, duration,
      status: paused ? "paused" : "loading", error: "", missingStream: null, locatingStream: false, locateError: "", locateMessage: "", list: playbackList,
      loop: sameVariation ? this.state.loop : null, navigating: false,
      selection: nextSelection, ...(nextSelection.eventLive ? { looping: false, timing: false } : {}), ...(sameSource ? {} : { options: null, optionsLoading: false, optionsError: "" }) });
    // A direct play or Next can come before the list's prepareSound(). Reuse a duration the
    // host already knows without starting a timing pass or delaying the play request.
    if (duration === null && !nextSelection.variation && !nextSelection.sequenceDraft && !(nextSelection.eventPreview || nextSelection.eventLive) && this.desktop.getKnownSoundDuration)
      void this.readKnownDuration(documentId, sound.sound_id);
    await this.request(() => this.desktop.playSound(documentId, sound.sound_id, position, this.state.looping, nextSelection, paused), generation);
  }

  toggle(documentId?: string, sound?: SoundRow, list?: PlaybackList) {
    if (documentId && sound && (documentId !== this.state.documentId || sound.sound_id !== this.state.sound?.sound_id)) {
      void this.play(documentId, sound, 0, false, list); return;
    }
    if (list) this.update({ list: { ...list } });
    if (this.state.status === "playing" || this.state.status === "loading") {
      this.update({ status: "paused" });
      void this.hold(() => this.desktop.pausePlayback()).catch(() => {});
    } else if (this.state.status === "paused") {
      this.update({ status: "loading" });
      void this.hold(() => this.desktop.resumePlayback()).catch(() => {});
    } else if (this.state.documentId && this.state.sound) {
      if (this.state.selection.eventLive) return; // A live token stands for one running event.
      if (this.selectedSequence) void this.playSelectedSequence();
      else void this.play(this.state.documentId, this.state.sound);
    }
  }

  seek(position: number) {
    if (this.state.selection.eventLive || !this.state.documentId || !this.state.sound || !Number.isFinite(position) || this.state.duration === null) return;
    const target = Math.max(0, Math.min(position, this.state.duration));
    // Stays paused if it was paused or had ended.
    void this.play(this.state.documentId, this.state.sound, target, this.state.status === "paused" || this.state.status === "ended");
  }

  /** Call after editing a sound. Drops cached durations and retimes it in the background (the
      bar shows "…", not "Unknown"). The editor replays it if it was playing. */
  invalidateSound(documentId: string, soundId: number) {
    // Other sounds can change too, like ones sharing the same wave.
    this.durations.forget(documentId);
    if (this.state.documentId === documentId && this.state.sound?.sound_id === soundId) {
      this.optionsRevision++;
      this.update({ duration: null, loop: null, selection: {}, options: null, optionsLoading: false, optionsError: "" });
      void this.refreshRow(documentId, soundId);
    }
    this.retime(documentId, soundId);
  }

  /** invalidateSound(), then continues the sound from its position if it's playing */
  replay(documentId: string, soundId: number) {
    const current = this.state;
    this.invalidateSound(documentId, soundId);
    if (current.documentId === documentId && current.sound?.sound_id === soundId && ["playing", "loading", "paused"].includes(current.status))
      void this.play(documentId, current.sound, current.position, current.status === "paused", current.list ?? undefined, current.selection);
  }

  stop() {
    this.selectedSequence = null; this.archiveName = null; this.navigationRevision++; this.optionsRevision++;
    this.halt();
    this.update({ ...empty, autoplay: this.state.autoplay, looping: this.state.looping });
  }
  /** Sets the window's tab archives. State for other archives is dropped unless borrowed. */
  retain(ids: string[]) {
    this.retained = new Set(ids);
    this.keepLive();
  }
  /** Keeps an archive from another window live, like for the paste sheet's track previews.

      @returns The release function. Call it once. */
  borrow(id: string): () => void {
    this.borrowed.set(id, (this.borrowed.get(id) ?? 0) + 1);
    this.keepLive();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = (this.borrowed.get(id) ?? 0) - 1;
      if (count > 0) this.borrowed.set(id, count);
      else this.borrowed.delete(id);
      this.keepLive();
    };
  }
  /** Drops state for archives neither retained nor borrowed */
  private keepLive() {
    this.liveDocuments = new Set([...this.retained, ...this.borrowed.keys()]);
    if (this.state.documentId && !this.liveDocuments.has(this.state.documentId)) this.stop();
    if (this.durationTarget && !this.liveDocuments.has(this.durationTarget.documentId)) this.cancelDurationPreparation();
    this.durations.keepOnly(this.liveDocuments);
    if (this.prepared && !this.liveDocuments.has(this.prepared.documentId)) this.prepared = null;
  }
  /** Subscribes to host playback, preview options and archive changes. Idempotent. A disposed
      player can attach again, since StrictMode remounts the app with the same player in dev. */
  attach() {
    if (this.unsubscribe.length) return;
    this.unsubscribe.push(this.desktop.onPlaybackState(this.receive), this.desktop.onPreviewOptions(this.receiveOptions),
      this.desktop.onArchiveChange(this.archiveChanged));
    // Test hosts may not implement it.
    if (this.desktop.onSoundRowsChanged) this.unsubscribe.push(this.desktop.onSoundRowsChanged(this.rowsChanged));
  }
  dispose() {
    this.cancelDurationPreparation();
    this.liveDocuments.clear();
    this.retained.clear();
    this.borrowed.clear();
    this.durations.clear();
    this.stop();
    this.unsubscribe.forEach(unsubscribe => unsubscribe());
    this.unsubscribe = [];
  }

  private halt() {
    this.generation++;
    if (this.state.status !== "idle" && this.state.status !== "error" && this.state.status !== "ended") {
      void this.request(() => this.desktop.stopPlayback().then(() => null));
    }
  }

  private fail(error: unknown, missingStream?: MissingStream) {
    this.navigationRevision++;
    this.halt();
    this.update({ notes: "", noteTracks: noTracks, status: "error", error: errorMessage(error), navigating: false,
      unsupported: false, missingStream: missingStream ?? null, locatingStream: false, locateError: "" });
  }

  /** Sends a request that starts a new host state revision */
  private async request(send: () => Promise<{ revision: number } | null>, generation?: number) {
    this.requests++;
    try {
      const sent = send();
      // Host states are held back while a request is in flight. An answer that never comes
      // would freeze the player, so stop waiting after REQUEST_WAIT_MS.
      const answer = await inTime(sent);
      // A late answer still counts when it arrives, like a refusal to play.
      if (answer === "late") void sent.then(late => this.answered(late, generation), error => this.refused(error, generation));
      else this.answered(answer, generation);
    } catch (error) {
      this.refused(error, generation);
    } finally {
      this.requests--;
      if (!this.requests && this.latest && this.latest.revision >= this.revision) this.apply(this.latest);
    }
  }

  private answered(answer: { revision: number } | null, generation?: number) {
    if (answer) this.revision = Math.max(this.revision, answer.revision);
    else this.refused(new Error("The sound can't play here."), generation);
  }

  private refused(error: unknown, generation?: number) {
    if (generation !== undefined && generation === this.generation) this.fail(error);
  }

  /** Pause or resume. Host states are held back meanwhile like for a request, since one pushed
      before the pause would undo it. Then syncs with the host. */
  private async hold(send: () => Promise<void>) {
    this.requests++;
    try {
      await inTime(send());
    } catch { /* sync() picks up the real state */ } finally {
      this.requests--;
    }
    await this.sync();
  }

  /** Catches up with the host after a request that doesn't start a revision */
  private async sync() {
    const state = await this.desktop.getPlaybackState();
    if (state && !this.requests && state.revision >= this.revision) this.apply(state);
  }

  private receive = (state: PlaybackState) => {
    this.latest = state;
    if (!this.requests && state.revision >= this.revision) this.apply(state);
  };

  private apply(host: PlaybackState) {
    const { documentId, sound } = this.state;
    if (!sound || host.documentId !== documentId || host.soundId !== sound.sound_id) {
      // The host stopped on its own, like when the archive closed.
      if (host.status === "idle" && sound && ["loading", "playing", "paused"].includes(this.state.status)) {
        this.update({ status: "idle", notes: "", noteTracks: noTracks });
      }
      return;
    }
    const ended = host.status === "ended" && this.state.status !== "ended";
    const completed = this.state;
    if (host.duration !== null && !this.state.selection.eventLive) this.durations.remember(documentId!, sound.sound_id, host.duration, this.state.selection);
    this.update({
      status: host.status === "idle" ? "idle" : host.status,
      position: host.position,
      // Keep the cached duration until the host has timed the sound.
      duration: this.state.selection.eventLive ? null : host.duration ?? this.state.duration,
      timing: this.state.selection.eventLive ? false : host.timing,
      loop: this.state.selection.eventLive ? null : host.loop ?? this.state.loop,
      error: host.error,
      unsupported: Boolean(host.error && host.unsupported),
      missingStream: host.missingStream,
      notes: host.notes,
      noteTracks: host.noteTracks.length ? host.noteTracks : noTracks,
    });
    if (ended) void this.playNext(completed, this.generation);
  }
}
