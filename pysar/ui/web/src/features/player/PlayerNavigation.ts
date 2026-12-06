import type { SoundRow } from "../../../shared/archives";
import type { PreviewSelection } from "../../../shared/playback";
import { ALL_KINDS } from "../../core/search/searchTypes";
import type { PlaybackList, PlayerState } from "./playerTypes";
import type { SoundPlayer } from "./SoundPlayer";

// How long in ms a sound selected in the list waits before it plays. A held
// arrow key selects faster than this, so only the sound the keys stop on
// plays.
const SELECT_SETTLE_MS = 45;

// Next, Previous and Autoplay skip empty sounds. They look ahead SKIP_PAGES
// pages of SKIP_PAGE rows before they give up, 256 rows away.
const SKIP_PAGE = 32;
const SKIP_PAGES = 8;

/**
 * A sound found in the list. row is null when the list ended or the pages
 * searched held only empty sounds.
 */
interface Playable {
  row: SoundRow | null;
  index: number;

  /** The number of rows in the list, or Infinity while it's unknown. */
  total: number;
}

/** Follow the filtered list for skips, autoplay and Play on select. */
export class PlayerNavigation {
  private readonly owner: SoundPlayer;

  // Goes up when Autoplay or Loop changes and when a skip starts. A pending
  // autoplay lookup from before then plays nothing.
  private autoplayRevision = 0;
  private pendingSelect: ReturnType<typeof setTimeout> | undefined;

  // Goes up with every play, stop and skip. A skip whose rows arrive after
  // that plays nothing.
  navigationRevision = 0;

  constructor(owner: SoundPlayer) {
    this.owner = owner;
  }

  /**
   * Turn Autoplay on or off. Turning it on turns Loop off, since a looping
   * sound never ends.
   */
  setAutoplay(enabled: boolean) {
    this.autoplayRevision++;
    if (!enabled || !this.owner.state.looping) {
      this.owner.update({ autoplay: enabled });
      return;
    }

    this.owner.update({ autoplay: true, looping: false });
    void this.owner.desktop.setPlaybackLoop(false).catch(() => {});
  }

  setPlayOnSelect(enabled: boolean) {
    this.cancelAudition();
    this.owner.update({ playOnSelect: enabled });
  }

  /**
   * Play a sound that the user just selected in the list, once the
   * selecting pauses. Nothing plays while Play on select is off. Another
   * play, skip or stop in the meantime cancels it. Cueing the sound doesn't,
   * since the list cues every sound the user selects.
   */
  audition(documentId: string, sound: SoundRow, list: PlaybackList) {
    this.cancelAudition();
    if (!this.owner.state.playOnSelect) {
      return;
    }

    this.pendingSelect = setTimeout(() => {
      if (this.owner.state.playOnSelect) {
        void this.owner.play(documentId, sound, 0, false, list);
      }
    }, SELECT_SETTLE_MS);
  }

  /** Drop a selected sound that waits to play. */
  cancelAudition() {
    clearTimeout(this.pendingSelect);
  }

  /** Turn Loop on or off. Loop turns Autoplay off. */
  setLoop(enabled: boolean) {
    if (this.owner.state.selection.eventLive || enabled === this.owner.state.looping) {
      return;
    }

    this.autoplayRevision++;
    if (enabled) {
      this.owner.update({ looping: true, autoplay: false });
    } else {
      this.owner.update({ looping: false });
    }

    // The host applies the change to the playing sound at once. With Loop off
    // the sound ends after the current pass.
    void this.owner.desktop.setPlaybackLoop(enabled).catch(() => {});
  }

  /**
   * Return the list that Next and Autoplay step through after a play request.
   *
   * Sequence drafts, event previews and live events get no list. Pass list as
   * null for no list either. Leave list undefined to keep the current list
   * when the same sound plays again, like after a seek or a track change.
   */
  listAfterPlay(
    sameSound: boolean,
    list: PlaybackList | null | undefined,
    selection: PreviewSelection,
  ): PlaybackList | null {
    if (selection.sequenceDraft || selection.eventPreview || selection.eventLive || list === null) {
      return null;
    }

    if (list) {
      return { ...list };
    }

    return sameSound ? this.owner.state.list : null;
  }

  /**
   * Play the sound after completed in its list once completed ended, while
   * Autoplay is on. Pass the generation of the ended playback. A play, a skip
   * or a change of Autoplay or Loop meanwhile cancels the next sound.
   */
  async playNext(completed: PlayerState, generation: number) {
    const { documentId, list } = completed;
    if (!completed.autoplay || completed.looping || completed.navigating || !documentId || !list) {
      return;
    }

    if (list.index + 1 >= (list.total ?? Infinity)) {
      return;
    }

    const revision = this.autoplayRevision;
    const wanted = () =>
      generation === this.owner.generation &&
      revision === this.autoplayRevision &&
      this.owner.state.autoplay &&
      !this.owner.state.looping;

    try {
      // The player keeps only a cursor into the source list and its filter.
      // When a sound ends, it fetches the next few rows instead of building a
      // playlist.
      const found = await this.playable(documentId, list, list.index + 1, 1);
      if (!wanted()) {
        return;
      }

      if (found?.row) {
        const next = { ...list, index: found.index, total: found.total };
        await this.owner.play(documentId, found.row, 0, false, next);
      }
    } catch (error) {
      if (wanted()) {
        this.owner.fail(error);
      }
    }
  }

  /**
   * Find the first sound that isn't empty, starting at index and going in
   * direction. Return null when the archive is gone.
   */
  private async playable(
    documentId: string,
    list: PlaybackList,
    index: number,
    direction: -1 | 1,
  ): Promise<Playable | null> {
    let total = list.total ?? Infinity;
    for (let page = 0; page < SKIP_PAGES && index >= 0 && index < total; page++) {
      const offset = direction > 0 ? index : Math.max(0, index - SKIP_PAGE + 1);
      const count = direction > 0 ? SKIP_PAGE : index - offset + 1;
      const types = list.types ?? ALL_KINDS;
      const found = await this.owner.desktop.getSoundPage(documentId, offset, count, list.query, types);
      if (!found) {
        return null;
      }

      total = found.total;
      const rows = found.rows.map((row, at) => ({ row, index: offset + at }));
      if (direction < 0) {
        rows.reverse();
      }

      const next = rows.find(each => !each.row.empty);
      if (next) {
        return { ...next, total };
      }

      if (!found.rows.length) {
        break;
      }

      index = direction > 0 ? offset + found.rows.length : offset - 1;
    }

    return { row: null, index, total };
  }

  /** Whether the list has a sound before or after the held one. */
  canSkip(direction: -1 | 1): boolean {
    const { documentId, sound, list, navigating } = this.owner.state;
    if (!documentId || !sound || !list || navigating) {
      return false;
    }

    const index = list.index + direction;
    return index >= 0 && index < (list.total ?? Infinity);
  }

  /** Play the sound before or after the held one, skipping empty sounds. */
  async skip(direction: -1 | 1) {
    const { documentId, list } = this.owner.state;
    if (!documentId || !list || !this.canSkip(direction)) {
      return;
    }

    this.cancelAudition();
    const index = list.index + direction;
    const revision = ++this.navigationRevision;

    // A manual skip overrides a pending autoplay lookup. navigating turns off
    // Next and Previous until the rows arrive. Repeated clicks then send one
    // row request at a time.
    this.autoplayRevision++;
    this.owner.update({ navigating: true });
    try {
      const found = await this.playable(documentId, list, index, direction);
      if (revision !== this.navigationRevision) {
        return;
      }

      if (found?.row) {
        const paused = this.owner.state.status === "paused";
        const next = { ...list, index: found.index, total: found.total };
        await this.owner.play(documentId, found.row, 0, paused, next);
      } else if (found && Number.isFinite(found.total)) {
        this.owner.update({ list: { ...list, total: found.total } });
      }
    } catch (error) {
      if (revision === this.navigationRevision) {
        this.owner.fail(error);
      }
    } finally {
      if (revision === this.navigationRevision) {
        this.owner.update({ navigating: false });
      }
    }
  }
}
