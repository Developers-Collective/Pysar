// Host calls and events of sound playback and of the system's media controls.

import type {
  MediaControl,
  NowPlaying,
  PlaybackState,
  PreviewOptions,
  PreviewOptionsUpdate,
} from "../../../shared/playback";
import { host, hostOr, on } from "../../core/hostBridge";
import {
  getSoundPage,
  getSoundRow,
  locateMissingFile,
  onArchiveChange,
  onSoundRowsChanged,
} from "../../core/workspace/archiveHost";
import type { PlayerDesktop } from "./playerTypes";

function preparePlayback(id?: string, soundId?: number): Promise<void> {
  if (!id) {
    return host("preparePlayback");
  }

  return host("preparePlayback", id, soundId ?? null);
}

function getPreviewOptions(id: string, soundId: number, sequenceDraft?: string): Promise<PreviewOptions | null> {
  if (!sequenceDraft) {
    return host("getPreviewOptions", id, soundId);
  }

  return host("getPreviewOptions", id, soundId, sequenceDraft);
}

/** The host's playback calls and events, as the window's player uses them. */
export const playerHost: PlayerDesktop = {
  playSound: (id, soundId, position, loop, selection, paused) =>
    host("playSound", id, soundId, position, loop, selection, paused),
  pausePlayback: () => host("pausePlayback"),
  resumePlayback: () => host("resumePlayback"),
  stopPlayback: () => host("stopPlayback"),
  setPlaybackLoop: enabled => host("setPlaybackLoop", enabled),
  getPlaybackState: () => host("getPlaybackState"),
  onPlaybackState: listener => on<PlaybackState>("desktop.playbackState", listener),
  preparePlayback,
  getSoundDuration: (id, soundId) => host("getSoundDuration", id, soundId),
  getKnownSoundDuration: (id, soundId) => hostOr("getKnownSoundDuration", null, id, soundId),
  getSoundPage,
  getSoundRow,
  onSoundRowsChanged,
  getPreviewOptions,
  onPreviewOptions: listener => on<PreviewOptionsUpdate>("desktop.previewOptions", listener),
  locateMissingFile,
  onArchiveChange,
};

export const setNowPlaying = (now: NowPlaying | null): Promise<void> => hostOr("setNowPlaying", undefined, now);

export const onMediaControl = (listener: (control: MediaControl) => void): (() => void) =>
  on<MediaControl>("desktop.mediaControl", listener);
