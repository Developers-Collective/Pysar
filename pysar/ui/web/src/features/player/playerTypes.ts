import type { ArchiveChange, SoundPage, SoundRow } from "../../../shared/archives";
import type {
  FileSearchMode,
  FileSearchResult,
  MissingFile,
  PlaybackState,
  PreviewLoop,
  PreviewNoteTrack,
  PreviewOptions,
  PreviewOptionsUpdate,
  PreviewSelection,
} from "../../../shared/playback";

export type PlayerStatus = "idle" | "loading" | "playing" | "paused" | "ended" | "error";

/** Where the held sound is in the list that Next and Autoplay follow. */
export interface PlaybackList {
  /** The list's search text. */
  query: string;

  /** The list's filter as type and state bits. Leave it out for all sounds. */
  types?: number;

  /** The held sound's row in the list. */
  index: number;

  /** The number of rows in the list, once it's known. */
  total?: number;
}

/** The playback snapshot read by controls across archive views. */
export interface PlayerState {
  /** Keys held at the position, as a PreviewNoteTrack.keys mask. */
  notes: string;
  noteTracks: readonly PreviewNoteTrack[];
  documentId: string | null;
  sound: SoundRow | null;
  status: PlayerStatus;
  position: number;
  duration: number | null;

  /** Whether the host is still determining the sound's duration. */
  timing: boolean;
  error: string;

  /** Whether error says that pysar_core can't play the sound yet. */
  unsupported?: boolean;

  /** The missing file that kept the sound from playing, or null. */
  missingFile: MissingFile | null;

  /** Whether a search for the missing file runs. */
  locatingFile: boolean;
  locateError: string;

  /** The result of a folder search for missing files. */
  locateMessage: string;
  autoplay: boolean;

  /** Whether a sound the user selects in the list plays at once. */
  playOnSelect: boolean;
  looping: boolean;
  loop: PreviewLoop | null;
  list: PlaybackList | null;

  /** Whether Next or Previous waits for the list's rows. */
  navigating: boolean;
  selection: PreviewSelection;
  options: PreviewOptions | null;
  optionsLoading: boolean;
  optionsError: string;
}

export const noTracks: readonly PreviewNoteTrack[] = [];

/** The state of a player that holds no sound. */
export const empty: PlayerState = {
  notes: "",
  noteTracks: noTracks,
  documentId: null,
  sound: null,
  status: "idle",
  position: 0,
  duration: null,
  timing: false,
  error: "",
  autoplay: false,
  playOnSelect: false,
  looping: false,
  loop: null,
  list: null,
  navigating: false,
  selection: {},
  options: null,
  optionsLoading: false,
  optionsError: "",
  missingFile: null,
  locatingFile: false,
  locateError: "",
  locateMessage: "",
};

/** The state fields of a sound whose tracks and variations aren't loaded. */
export const noOptions: Pick<PlayerState, "options" | "optionsLoading" | "optionsError"> = {
  options: null,
  optionsLoading: false,
  optionsError: "",
};

/**
 * Return the state of a player that holds no sound but keeps the modes of
 * state: Autoplay, Play on select and Loop.
 */
export function cleared(state: PlayerState): PlayerState {
  return { ...empty, autoplay: state.autoplay, playOnSelect: state.playOnSelect, looping: state.looping };
}

/** Host calls and subscriptions needed by the window's player. */
export interface PlayerDesktop {
  playSound(
    id: string,
    soundId: number,
    position: number,
    loop: boolean,
    selection: PreviewSelection,
    paused: boolean,
  ): Promise<{ revision: number } | null>;
  pausePlayback(): Promise<void>;
  resumePlayback(): Promise<void>;
  stopPlayback(): Promise<void>;
  setPlaybackLoop(enabled: boolean): Promise<void>;
  getPlaybackState(): Promise<PlaybackState | null>;
  onPlaybackState(listener: (state: PlaybackState) => void): () => void;
  preparePlayback(id?: string, soundId?: number): Promise<void>;
  getSoundDuration(id: string, soundId: number): Promise<number | null>;
  getKnownSoundDuration?(id: string, soundId: number): Promise<number | null>;
  getSoundPage(id: string, offset: number, limit: number, query: string, types?: number): Promise<SoundPage | null>;
  getSoundRow(id: string, soundId: number): Promise<SoundRow | null>;
  onSoundRowsChanged?(listener: (change: { id: string }) => void): () => void;
  getPreviewOptions(id: string, soundId: number, sequenceDraft?: string): Promise<PreviewOptions | null>;
  onPreviewOptions(listener: (update: PreviewOptionsUpdate) => void): () => void;
  locateMissingFile(id: string, storedPath: string | null, mode?: FileSearchMode): Promise<FileSearchResult>;
  onArchiveChange(listener: (change: ArchiveChange) => void): () => void;
}

/** A sequence draft that is ready to play, with the name the player shows. */
export interface PreparedSequence {
  selection: PreviewSelection;
  name: string;
}

/** How the player takes the sound that the sequence editor selects. */
export interface SequenceTarget {
  /** The label in the sequence's code that the draft plays from. */
  focusLabel: string;

  /** Whether focusLabel is the sound's own entry label in the archive. */
  archiveEntry: boolean;

  /**
   * Keep the sound playing when the player already plays it from the same
   * label, like when the editor opens over the playing sound.
   */
  preservePlayback: boolean;

  /** The sound's name in its archive, while the player shows the editor's. */
  archiveName?: string;
}
