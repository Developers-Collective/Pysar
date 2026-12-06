import type { ArchiveChange, SoundRow } from "../../../shared/archives";
import type { FileSearchMode, FileSearchResult } from "../../../shared/playback";
import { errorMessage } from "../../core/common";
import { fileKind } from "../../core/wording/words";
import { rowNow } from "../../core/workspace/soundPresence";
import { noOptions } from "./playerTypes";
import { foundFiles, missingFileNextStep } from "./playerWords";
import { reloadPreviewOptions } from "./previewOptions";
import type { SoundPlayer } from "./SoundPlayer";

/** Keep playback attached to live archives and follow their edits. */
export class PlayerArchives {
  private readonly owner: SoundPlayer;

  /**
   * The IDs of the archives that the player may play: the window's tabs from
   * retain() and the archives that other code borrowed with borrow().
   */
  liveDocuments = new Set<string>();
  private retained = new Set<string>();

  // How many borrows of each archive are still unreleased.
  private borrowed = new Map<string, number>();

  // The held sound's name in its archive, or null when unknown. The player
  // can show the sequence editor's name for the sound instead, with a label
  // and "(draft)" added. After an archive change, a different name at the
  // sound's index means that another sound took its place.
  archiveName: string | null = null;

  constructor(owner: SoundPlayer) {
    this.owner = owner;
  }

  /**
   * Return the held sound with its name in the archive, not the sequence
   * editor's name for it. Event previews and live events have no sound in the
   * list and return null.
   */
  archiveSound(): SoundRow | null {
    const { sound, selection } = this.owner.state;
    if (!sound || selection.eventPreview || selection.eventLive) {
      return null;
    }

    return { ...sound, name: this.archiveName ?? sound.name };
  }

  /**
   * Ask the host to locate a missing file by its stored path. In "folder" mode
   * the host searches a folder for all missing files of the archive.
   *
   * Finding any file forgets the archive's cached durations, since sounds can
   * share a file.
   */
  async findFiles(documentId: string, storedPath: string | null, mode: FileSearchMode): Promise<FileSearchResult> {
    const result = await this.owner.desktop.locateMissingFile(documentId, storedPath, mode);
    if (result === true || (result && "matched" in result && result.matched > 0)) {
      this.owner.timing.durations.forget(documentId);
    }

    return result;
  }

  /** Follow an edit, undo or redo of an archive that the player may play. */
  archiveChanged = (change: ArchiveChange) => {
    if (!this.liveDocuments.has(change.id)) {
      return;
    }

    this.owner.timing.durations.forget(change.id);
    const { documentId, sound, selection } = this.owner.state;
    const held = documentId === change.id;
    if (held && (selection.eventPreview || selection.eventLive)) {
      this.owner.stop();
      return;
    }

    if (!held || !sound) {
      this.owner.timing.retimeSelected(change.id);
      return;
    }

    void this.follow(change, sound.sound_id);
  };

  /**
   * Bring the held sound up to date after its archive changed.
   *
   * A sound that's gone stops. After an undo or redo, a playing sound
   * continues from its position with the new data. A sound that isn't playing
   * gets its duration timed again.
   */
  private async follow(change: ArchiveChange, soundId: number) {
    const generation = this.owner.generation;

    // A sound that was replayed during the refresh already uses the new data.
    const kept = await this.refreshRow(change.id, soundId);
    if (!kept || generation !== this.owner.generation) {
      return;
    }

    const { sound, status, position, selection, list } = this.owner.state;
    if (!sound) {
      return;
    }

    // Editors replay their own edits with replay(). Undo and redo replay here
    // from the current position.
    const active = status === "playing" || status === "paused" || status === "loading";
    if (change.action !== "edit" && active) {
      this.owner.optionsRevision++;
      this.owner.update({ duration: null, loop: null, ...noOptions });
      void this.owner.play(change.id, sound, position, status === "paused", list ?? undefined, selection);
      return;
    }

    // Any change can touch what the sound plays, like a region added to its
    // bank. Read its tracks and variations again.
    void reloadPreviewOptions(this.owner);

    // The sound is probably as long as before. Keep showing the old duration
    // until the new one is timed. invalidateSound() times edits of the sound
    // itself from scratch.
    if (!active) {
      this.owner.timing.retime(change.id, sound.sound_id, true);
    }
  }

  /** Drop the cached data of a sound that an edit changed and time it again. */
  invalidateSound(documentId: string, soundId: number) {
    this.owner.timing.durations.forget(documentId);
    const { state } = this.owner;
    if (state.documentId === documentId && state.sound?.sound_id === soundId) {
      this.owner.optionsRevision++;
      this.owner.update({ duration: null, loop: null, selection: {}, ...noOptions });
      void this.refreshRow(documentId, soundId);
    }

    this.owner.timing.retime(documentId, soundId);
  }

  /** Invalidate a sound after an edit and restart it in place if it plays. */
  replay(documentId: string, soundId: number) {
    const before = this.owner.state;
    this.invalidateSound(documentId, soundId);

    const { sound, status } = before;
    const active = status === "playing" || status === "loading" || status === "paused";
    if (before.documentId !== documentId || sound?.sound_id !== soundId || !active) {
      return;
    }

    const list = before.list ?? undefined;
    void this.owner.play(documentId, sound, before.position, status === "paused", list, before.selection);
  }

  /**
   * Stop the held sound if its ID is at or past the archive's new sound
   * count, like after undoing the paste that added the sound. A selected or
   * timed sound past the count is dropped too.
   */
  recount(documentId: string, count: number) {
    const { documentId: current, sound } = this.owner.state;
    if (current === documentId && sound && sound.sound_id >= count) {
      this.owner.stop();
    }

    this.owner.timing.recount(documentId, count);
  }

  /**
   * Fetch the held sound's row again and take its empty flag, states and
   * track count.
   *
   * Return false when the sound is gone or another sound took its index. The
   * player then stops. Also return false when the player holds another sound
   * by the time the row arrives.
   */
  async refreshRow(documentId: string, soundId: number): Promise<boolean> {
    if (this.owner.state.selection.eventPreview || this.owner.state.selection.eventLive) {
      return true;
    }

    const name = this.archiveName;
    const row = await rowNow((id, index) => this.owner.desktop.getSoundRow(id, index), documentId, soundId);
    const { sound } = this.owner.state;
    if (this.owner.state.documentId !== documentId || sound?.sound_id !== soundId) {
      return false;
    }

    // Stop when the sound is gone or another sound took its index. A changed
    // archiveName means the player already replayed the new sound at that
    // index. It keeps playing.
    const replaced = row && name !== null && this.archiveName === name && row.name !== name;
    if (row === null || replaced) {
      this.owner.stop();
      return false;
    }

    // A sequence draft plays its own data, not the archive's. Keep the old
    // state when the host couldn't answer.
    if (!row || this.owner.sequence.selectedSequence || this.owner.state.selection.sequenceDraft) {
      return true;
    }

    const changed =
      (row.empty ?? null) !== (sound.empty ?? null) ||
      JSON.stringify(row.states ?? {}) !== JSON.stringify(sound.states ?? {}) ||
      (row.tracks ?? null) !== (sound.tracks ?? null);
    if (changed) {
      const refreshed = { ...sound, empty: row.empty ?? null, states: row.states, tracks: row.tracks ?? null };
      this.owner.update({ sound: refreshed });
    }

    return true;
  }

  /** Refresh the held sound after the host changed rows of its archive. */
  rowsChanged = (change: { id: string }) => {
    const { documentId, sound } = this.owner.state;
    if (documentId === change.id && sound && this.liveDocuments.has(change.id)) {
      void this.refreshRow(change.id, sound.sound_id);
    }
  };

  /**
   * Find the missing file that the held sound needs.
   *
   * In "file" mode the user picks the file. In "folder" mode the host searches
   * a folder for all missing files. The sound plays once its own file is found.
   */
  async locateFile(mode: FileSearchMode = "file") {
    const { documentId, sound, missingFile, locatingFile } = this.owner.state;
    if (!documentId || !sound || !missingFile || locatingFile) {
      return;
    }

    const generation = this.owner.generation;
    this.owner.update({ locatingFile: true, locateError: "", locateMessage: "" });
    try {
      const result = await this.findFiles(documentId, missingFile.storedPath, mode);
      if (generation !== this.owner.generation) {
        return;
      }

      const folder = result && result !== true && "matched" in result ? result : null;
      const message = folder ? foundFiles(folder.matched, folder.total, folder.ambiguous) : "";
      if (result === true || folder?.currentResolved) {
        this.owner.optionsRevision++;
        this.owner.update({ duration: null, ...noOptions });
        const playback = this.owner.play(documentId, sound, 0, false, undefined, {});
        this.owner.update({ locateMessage: message });
        await playback;
      } else if (folder) {
        const locateError = missingFileNextStep(fileKind(missingFile.kind));
        this.owner.update({ locateMessage: message, locateError });
      } else if (result && "error" in result) {
        this.owner.update({ locateError: result.error });
      }
    } catch (error) {
      if (generation === this.owner.generation) {
        this.owner.update({ locateError: errorMessage(error) });
      }
    } finally {
      if (generation === this.owner.generation) {
        this.owner.update({ locatingFile: false });
      }
    }
  }

  /**
   * Set the archives of the window's tabs. The player drops its state for
   * other archives unless they are borrowed.
   */
  retain(ids: string[]) {
    this.retained = new Set(ids);
    this.keepLive();
  }

  /**
   * Keep an archive from another window live, like for the paste sheet's
   * track previews. Return the function that releases the archive. Calling it
   * again does nothing.
   */
  borrow(id: string): () => void {
    this.borrowed.set(id, (this.borrowed.get(id) ?? 0) + 1);
    this.keepLive();

    let released = false;
    return () => {
      if (released) {
        return;
      }

      released = true;
      const count = (this.borrowed.get(id) ?? 0) - 1;
      if (count > 0) {
        this.borrowed.set(id, count);
      } else {
        this.borrowed.delete(id);
      }

      this.keepLive();
    };
  }

  /** Forget every archive, as when the player is disposed. */
  clear() {
    this.liveDocuments.clear();
    this.retained.clear();
    this.borrowed.clear();
  }

  /** Drop the state of archives that are neither retained nor borrowed. */
  private keepLive() {
    this.liveDocuments = new Set([...this.retained, ...this.borrowed.keys()]);
    if (this.owner.state.documentId && !this.liveDocuments.has(this.owner.state.documentId)) {
      this.owner.stop();
    }

    this.owner.timing.keepOnly(this.liveDocuments);
  }
}
