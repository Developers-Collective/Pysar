// The held sound's tracks and variations: loading them from the host and
// playing the ones that the user picks. The player's optionsRevision keeps a
// late host answer from replacing newer options.

import type { PreviewOptions, PreviewOptionsUpdate, PreviewSelection } from "../../../shared/playback";
import { errorMessage } from "../../core/common";
import type { SoundPlayer } from "./SoundPlayer";

/**
 * Load the tracks and variations of a held sequence or stream. Do nothing
 * when the player has them, is loading them or failed to load them.
 */
export function preparePreviewOptions(player: SoundPlayer): void {
  const { sound, status, options, optionsLoading, optionsError, selection } = player.state;
  const picks = sound?.sound_type === "SEQ" || sound?.sound_type === "STRM";
  if (!picks || selection.eventPreview || selection.eventLive || options || optionsLoading || optionsError) {
    return;
  }

  // A sound that is still starting has no options yet. The host computes
  // them meanwhile and pushes slow ones later. A sound that waits in the
  // player, like the list's selection, asks for them now.
  if (status !== "loading" && status !== "error") {
    void loadPreviewOptions(player);
  }
}

/** Ask the host for the held sound's tracks and variations. */
export async function loadPreviewOptions(player: SoundPlayer): Promise<void> {
  const { documentId, sound, options, optionsLoading, selection } = player.state;
  if (!documentId || !sound || selection.eventPreview || selection.eventLive || options || optionsLoading) {
    return;
  }

  const revision = player.optionsRevision;
  player.update({ optionsLoading: true, optionsError: "" });
  try {
    // A sequence draft has the tracks and variations of its own code.
    const result = await player.desktop.getPreviewOptions(documentId, sound.sound_id, selection.sequenceDraft);
    if (revision === player.optionsRevision) {
      player.update({ options: result, optionsLoading: false });
    }
  } catch (error) {
    if (revision === player.optionsRevision) {
      player.update({ optionsLoading: false, optionsError: errorMessage(error) });
    }
  }
}

/**
 * Read the held sound's tracks and variations again after its archive
 * changed. An edit elsewhere can change them, like a new region in the
 * sound's bank or code that its sequence shares with others.
 *
 * The options that show stay until the new ones are complete, so the picker
 * doesn't blink on every edit. A sound whose options were never read is left
 * alone. It reads them when it needs them.
 */
export async function reloadPreviewOptions(player: SoundPlayer): Promise<void> {
  const { documentId, sound, options, optionsLoading, selection } = player.state;
  const picks = sound?.sound_type === "SEQ" || sound?.sound_type === "STRM";
  if (!documentId || !sound || !picks || selection.eventPreview || selection.eventLive) {
    return;
  }

  if (!options && !optionsLoading) {
    return;
  }

  // Raising the revision drops an answer still in flight. That answer
  // describes the archive from before the change.
  const revision = ++player.optionsRevision;
  try {
    const result = await player.desktop.getPreviewOptions(documentId, sound.sound_id, selection.sequenceDraft);
    if (revision !== player.optionsRevision) {
      return;
    }

    // A search that still runs pushes its variations later. The ones from
    // before the edit show until then.
    if (result && !result.complete && player.state.options) {
      return;
    }

    const kept = keptSelection(player.state.selection, result);
    player.update({ options: result, optionsLoading: false, optionsError: "", selection: kept });
  } catch (error) {
    if (revision === player.optionsRevision) {
      player.update({ optionsLoading: false, optionsError: errorMessage(error) });
    }
  }
}

/** Take the options that the host pushed, if they are the held sound's. */
export function receivePreviewOptions(player: SoundPlayer, update: PreviewOptionsUpdate): void {
  const { documentId, sound, selection } = player.state;
  const event = selection.eventPreview || selection.eventLive;
  const held = update.documentId === documentId && update.soundId === sound?.sound_id;
  if (event || !held || update.sequenceDraft !== selection.sequenceDraft) {
    return;
  }

  const kept = keptSelection(selection, update.options);
  player.update({ options: update.options, optionsLoading: false, optionsError: "", selection: kept });
}

/**
 * Whether next plays from the same source as current: the archive's sound,
 * the same sequence draft or the same event. Each source has its own tracks
 * and variations.
 */
export function samePreviewSource(current: PreviewSelection, next: PreviewSelection): boolean {
  return (
    next.sequenceDraft === current.sequenceDraft &&
    next.eventPreview === current.eventPreview &&
    next.eventLive === current.eventLive
  );
}

/**
 * Return selection without the variation and the tracks that options no
 * longer offer. An edit can take them away, and the host refuses to play a
 * choice that it doesn't know. Return selection unchanged while the host
 * still searches for options.
 */
export function keptSelection(selection: PreviewSelection, options: PreviewOptions | null): PreviewSelection {
  if (!options?.complete) {
    return selection;
  }

  const offered = new Set(options.tracks.map(track => track.id));
  const variationOffered = options.variations.some(each => each.id === selection.variation);
  const tracksOffered = selection.tracks?.every(id => offered.has(id)) ?? true;
  if ((selection.variation === undefined || variationOffered) && tracksOffered) {
    return selection;
  }

  const kept = { ...selection };
  if (!variationOffered) {
    delete kept.variation;
  }

  if (!tracksOffered) {
    delete kept.tracks;
  }

  return kept;
}

/**
 * Play the held sound with the tracks and the variation that selection picks.
 * A selection that the sound's options don't offer is ignored.
 *
 * A sound that only waits in the player keeps the selection for when it
 * plays.
 */
export function applyPreviewSelection(player: SoundPlayer, selection: PreviewSelection): void {
  const { documentId, sound, options, status, position } = player.state;
  if (!documentId || !sound || !options) {
    return;
  }

  const offered = new Set(options.tracks.map(track => track.id));
  const tracks = selection.tracks;
  if (tracks && (!tracks.length || !tracks.every(id => offered.has(id)))) {
    return;
  }

  if (selection.variation && !options.variations.some(variation => variation.id === selection.variation)) {
    return;
  }

  if (JSON.stringify(selection) === JSON.stringify(player.state.selection)) {
    return;
  }

  const sameVariation = selection.variation === player.state.selection.variation;

  // Another variation has another length. Playing it tells that length.
  if (status === "idle") {
    if (sameVariation) {
      player.update({ selection });
    } else {
      player.update({ selection, duration: null, loop: null });
    }

    return;
  }

  // Tracks share a timeline, so changing them keeps the position. Another
  // variation can take another course, so it restarts.
  const finished = status === "ended" || status === "error";
  const from = sameVariation && !finished ? position : 0;
  void player.play(documentId, sound, from, status === "paused", undefined, selection);
}
