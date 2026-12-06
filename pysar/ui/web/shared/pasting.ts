/** One sound of a planned paste. */
export interface PasteSoundPlan {
  soundId: number;
  name: string;
  soundType: string;

  /** Name in the target, changed if the original name is already used. */
  newName: string;

  /**
   * The index of the best-fitting PastePlan.players entry, as chosen by
   * pysar_core's suggested_player. Null if no player fits.
   */
  player: number | null;

  /**
   * The suggested name for a new player when player is null. The new player
   * copies the source sound's player settings.
   */
  newPlayer: string | null;

  /** Default groups for its files when it gets a new player. */
  newPlayerGroups: number[];

  /**
   * Sound types supported in the target, such as "SEQ" or "STRM". The source
   * type comes first if supported. Otherwise the first type is the default.
   * Changing type renders audio from the original sound.
   */
  kinds: string[];

  /**
   * Player and group suggestions for each sound kind. Changing the kind selects
   * these suggestions unless the user already chose a player. Empty for a
   * blocked sound.
   */
  suggestions: Record<string, PasteSuggestion>;

  /** Why the sound cannot be pasted. The paste skips this sound. */
  blocked: string | null;

  /**
   * Why the pasted sound would be incomplete, such as a stream with a missing
   * file. When PastePlan.suggestedGroups is empty this can also explain why the
   * sound's original kind would not load in the game.
   */
  warning: string | null;
}

/** Default player and groups for a sound as one of its kinds. */
export interface PasteSuggestion {
  player: number | null;
  newPlayer: string | null;
  newPlayerGroups: number[];

  /**
   * Suggested groups for this player. An absent value uses the player's
   * suggestedGroups. A null player uses newPlayerGroups.
   *
   * If the player's groups cannot hold the sound's file kinds and its heap
   * cannot load them, use the target group holding the most files of those
   * kinds.
   */
  groups?: number[];

  /**
   * Why the player needs a group to load the sound's files, as reported by
   * pysar_core's shortfalls. Wii sequence banks and wave data can only load
   * from groups. The sheet shows this warning while no group is chosen. Null if
   * the heap can load the files or no files need loading.
   */
  warning?: string | null;
}

/** Source or target archive of a paste. */
export interface PasteArchive {
  id: string;
  title: string;
  platform: string;

  /** Path inside its ROM (ArchiveDocument.inner). */
  inner: string | null;
}

/** A sample format the target can encode new waves and streams in. */
export interface PasteSampleFormat {
  value: string;
  label: string;
}

/** What a paste would do, from desktop.planPaste. */
export interface PastePlan {
  source: PasteArchive;
  target: PasteArchive;

  /**
   * The mode "copy" keeps stored files on the same platform. The mode "port"
   * rebuilds files in the target's formats.
   */
  mode: "copy" | "port";
  sounds: PasteSoundPlan[];

  /** The target's players with their default groups. */
  players: PastePlayer[];
  groups: { index: number; name: string }[];

  /** Default groups for the files, given each sound's suggested player. */
  suggestedGroups: number[];

  /**
   * Encodings for new waves and streams, with the target's default first. Used
   * when porting a sound or changing its type.
   */
  sampleFormats: PasteSampleFormat[];

  /**
   * The subset of sampleFormats values allowed for streams, such as only
   * DSP-ADPCM on the Wii. An absent value permits every sample format.
   */
  streamSampleFormats?: string[];

  /** Limits on stereo stream tracks and total channels in the target. */
  streamLimits: { tracks: number; channels: number };

  /** Why nothing can be pasted, e.g. every sound is blocked. */
  blocked: string | null;

  /**
   * Whether a paste can create players. False for JAudio archives because their
   * players are sound-table categories. Absent means true.
   */
  newPlayers?: boolean;

  /**
   * Target editRevision at planning time. The host refuses the paste if it
   * changed.
   */
  editRevision: number;

  /**
   * The source archive's editRevision when the plan was made. This equals
   * editRevision when pasting within one archive. The sheet replans after
   * source changes and discards track lists with a different
   * SequenceTracks.revision.
   */
  sourceRevision: number;
}

/**
 * How a port reproduces a sound. The mode "semantic" keeps commands and waves
 * for the target hardware to play. The mode "output" matches the original sound
 * as closely as the target permits. It renders audio where the target cannot
 * reproduce the source.
 */
export type PasteFidelity = "semantic" | "output";

/** A sequence track that can be mixed into a stream. */
export interface SequenceTrack {
  /** Track number in the sequence, 0 to 15. */
  track: number;

  /** Display label naming its instruments, like "Track 3: Strings, Piano". */
  label: string;

  /** Notes played in one pass. 0 for a control track. */
  notes: number;

  /** Mostly drums by its instruments. Used by the "Drums apart" layout. */
  drums: boolean;
}

/** Tracks and loop of a sequence that's about to become a stream. */
export interface SequenceTracks {
  tracks: SequenceTrack[];

  /** The sequence's loop in seconds, null if it doesn't loop. */
  loop: { start: number; end: number } | null;

  /** Seconds to the loop end, or to the end if it doesn't loop. */
  duration: number;

  /**
   * The source archive's editRevision. A mismatch with PastePlan.sourceRevision
   * means these tracks are stale.
   */
  revision: number;
}

/** The sheet's choice for one sound. */
export interface PasteSoundChoice {
  soundId: number;

  /**
   * A target player index or the name of a new player. Sounds sharing a new
   * player create that player once. Its settings come from the first sound's
   * source player.
   */
  player: number | { newName: string };

  /** One of PasteSoundPlan.kinds. */
  kind: string;

  /**
   * The sequence tracks to mix into each stereo stream track. Each inner list
   * contains SequenceTrack.track numbers, such as [[0, 1], [2]].
   *
   * Each sequence track can appear at most once. Unlisted tracks are omitted.
   * An absent value mixes all sequence tracks into one stream track. The number
   * of stream tracks cannot exceed PastePlan.streamLimits.tracks.
   */
  streamTracks?: number[][];
}

/** The sheet's choices for the whole paste. */
export interface PasteOptions {
  /** Sounds to paste in the plan's order. Sounds left out aren't pasted. */
  sounds: PasteSoundChoice[];
  groups: number[];
  fidelity: PasteFidelity;

  /** A PastePlan.sampleFormats value, or null for the target's default. */
  sampleFormat: string | null;
}

/** Outcome for one sound of a paste. */
export interface PastedSound {
  /** Its id in the source. */
  soundId: number;
  name: string;

  /** Id and name in the target, null if it wasn't pasted. */
  newSoundId: number | null;
  newName: string | null;

  /** Sound type it became, null if it wasn't pasted. */
  newKind: string | null;

  /**
   * Loop of the resulting stream or wave in seconds. Null if it doesn't loop
   * or is a sequence.
   */
  newLoop?: { start: number; end: number } | null;

  /** Differences in how the pasted sound plays in the target. */
  notes: string[];

  /** Why it wasn't pasted. */
  error: string | null;

  /** Technical error text for the Details disclosure. */
  errorDetails?: string | null;
}

/** Result of a paste. A successful paste is a single undoable edit. */
export type PasteResult =
  | {
      sounds: PastedSound[];

      /** Undo label for the Edit menu, like "Paste 3 sounds". */
      description: string;
      dirty: boolean;
      editRevision: number;
    }
  | {
      error: string;

      /** Technical error text for the Details disclosure. */
      details?: string | null;

      /**
       * The target or source changed after planning. A stream's track layout
       * may no longer match its sequence. Replanning may succeed.
       */
      changed?: boolean;

      /** With changed: the id of the archive that changed. */
      changedArchive?: string;
    };

/**
 * Per-sound paste progress (desktop.onPasteProgress), addressed by the paste's
 * token.
 */
export interface PasteProgress {
  token: string;
  done: number;
  total: number;

  /** Source name of the sound being pasted. */
  current: string | null;
}

/** A target player with its supported sound kinds and suggested groups. */
export interface PastePlayer {
  index: number;
  name: string;
  suggestedGroups: number[];

  /**
   * The sound types this player can accept. DS stream players accept only
   * streams. Other DS players accept no streams. For JAudio these are the sound
   * types permitted in that sound-table category.
   */
  kinds: string[];
}

export type { SoundDragOver, SoundDragPoint, SoundDrop, SoundTransfer, TransferSound } from "./soundTransfer";
