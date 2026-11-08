// Protocol types for pasting sounds from one archive into another.
//
// A paste starts from Copy/Paste or from dragging sounds onto another tab or window. The
// paste sheet (src/pasting/PasteSheet.tsx) asks for a PastePlan, the user picks
// PasteOptions, and the host (pysar/ui/views/pasting/) applies them with pysar_core's
// paste_sound(). Same-platform pastes copy the stored files. Cross-platform pastes rebuild
// them in the target's formats.

/** A sound as the list showed it when it was copied or dragged. */
export interface TransferSound {
  soundId: number;
  name: string;
  /** "SEQ", "WAVE" or "STRM" */
  soundType: string;
}

/** Sounds from one archive. The host looks each up by id, or by name if the ids shifted since. */
export interface SoundTransfer {
  sourceId: string;
  sounds: TransferSound[];
  /** Total count when `sounds` is truncated. Drag moves carry only what the ghost shows,
      the drop carries all of them. */
  count?: number;
}

/** One sound of a planned paste. */
export interface PasteSoundPlan {
  soundId: number;
  name: string;
  soundType: string;
  /** Its name in the target, renamed if the target already has one by that name. */
  newName: string;
  /** Index into PastePlan.players of the best fit (pysar_core's suggested_player), or null
      if none fits. */
  player: number | null;
  /** When player is null, the suggested name for a new player copied from its own player's
      settings. */
  newPlayer: string | null;
  /** Default groups for its files when it gets a new player. */
  newPlayerGroups: number[];
  /** Sound types it can become in the target ("SEQ", "WAVE", "STRM"), its own first. A
      different type is rendered from the original. If the target can't take its own type
      (a wave sound into a DS archive), the first entry is the default. */
  kinds: string[];
  /** Player and group suggestions per kind. The sheet switches to them when the user changes
      the type, unless they picked the player by hand. Empty for a blocked sound. */
  suggestions: Record<string, PasteSuggestion>;
  /** Why it can't be pasted, e.g. a wave sound into a DS archive. The paste skips it. */
  blocked: string | null;
  /** Pasted but incomplete, e.g. a copied stream whose file is missing. If
      PastePlan.suggestedGroups is empty, this is its own kind's suggestion warning (it
      wouldn't load in-game). */
  warning: string | null;
}

/** Default player and groups for a sound as one of its kinds. */
export interface PasteSuggestion {
  player: number | null;
  newPlayer: string | null;
  newPlayerGroups: number[];
  /** Default groups with this player (newPlayerGroups when player is null). Usually the
      player's suggestedGroups. When those groups hold none of the sound's file kinds and the
      player's heap can't load them, it's the target group holding the most files of those
      kinds instead. Absent means the player's suggestedGroups. */
  groups?: number[];
  /** Why it won't load in-game with this player unless a group loads its files (pysar_core's
      shortfalls). On the Wii, sequence banks and wave data only load from groups. Shown
      while no group is chosen. Null if the heap can hold them or there are none. */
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
  /** "copy" keeps the stored files (same platform). "port" rebuilds them in the target's
      formats. */
  mode: "copy" | "port";
  sounds: PasteSoundPlan[];
  /** The target's players with their default groups (pysar_core's suggested_groups). */
  players: {
    index: number;
    name: string;
    suggestedGroups: number[];
    /** Sound types it can play. On the DS a stream player plays only streams and the others
        play none. For JAudio it's the types a paste can put in that sound-table category. */
    kinds: string[];
  }[];
  groups: { index: number; name: string }[];
  /** Default groups for the pasted files, given each sound's suggested player. */
  suggestedGroups: number[];
  /** Encodings for new waves and streams, the target's default first. Used for ports and
      type changes. */
  sampleFormats: PasteSampleFormat[];
  /** The subset of sampleFormats values allowed for streams, e.g. only DSP-ADPCM on the Wii.
      Absent means all of them. */
  streamSampleFormats?: string[];
  /** Max stream tracks (each a stereo pair) and max total channels in the target. */
  streamLimits: { tracks: number; channels: number };
  /** Why nothing can be pasted, e.g. every sound is blocked. */
  blocked: string | null;
  /** The target is in safe mode. New sounds go after the game's own. */
  safeMode: boolean;
  /** False for JAudio archives, whose players are the sound-table categories. Absent means
      true. */
  newPlayers?: boolean;
  /** Target editRevision at planning time. The host refuses the paste if it changed. */
  editRevision: number;
  /** Source editRevision at planning time (equal to editRevision within one archive). The
      sheet replans when the source changes and drops track lists from other revisions
      (SequenceTracks.revision). */
  sourceRevision: number;
}

/** How a port reproduces a sound. "semantic" keeps the same commands and waves and lets the
    target hardware play them. "output" matches the original's output as closely as the
    target allows, rendering where it can't. */
export type PasteFidelity = "semantic" | "output";

/** A sequence track that can be mixed into a stream (desktop.getSequenceTracks). */
export interface SequenceTrack {
  /** Track number in the sequence, 0 to 15. */
  track: number;
  /** Display label naming its instruments, like "Track 3 · Strings, Piano". */
  label: string;
  /** Notes played in one pass. 0 for a control track. */
  notes: number;
  /** Mostly drums by its instruments. Used by the "Drums apart" layout. */
  drums: boolean;
}

/** Tracks and loop of a sequence that's about to become a stream (desktop.getSequenceTracks). */
export interface SequenceTracks {
  tracks: SequenceTrack[];
  /** The sequence's loop in seconds, null if it doesn't loop. */
  loop: { start: number; end: number } | null;
  /** Seconds to the loop end, or to the end if it doesn't loop. */
  duration: number;
  /** editRevision of the source archive. A mismatch with PastePlan.sourceRevision means the
      tracks are stale. */
  revision: number;
}

/** The sheet's choice for one sound. */
export interface PasteSoundChoice {
  soundId: number;
  /** A target player index, or a new player by name. Sounds sharing a new player create it
      once, with the settings of the first sound's own player. */
  player: number | { newName: string };
  /** One of PasteSoundPlan.kinds. */
  kind: string;
  /** For a sequence that becomes a stream: each stream track lists the sequence tracks
      (SequenceTrack.track) mixed into it in stereo. A sequence track appears at most once.
      Unlisted ones are dropped. Absent means all in one track. At most
      PastePlan.streamLimits.tracks entries. */
  streamTracks?: number[][];
}

/** The sheet's choices for the whole paste. */
export interface PasteOptions {
  /** Sounds to paste in the plan's order. Sounds left out aren't pasted. */
  sounds: PasteSoundChoice[];
  groups: number[];
  fidelity: PasteFidelity;
  /** One of PastePlan.sampleFormats' values, or null for the target's default. */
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
  /** Loop of the resulting stream or wave in seconds. Null if it doesn't loop or is a sequence. */
  newLoop?: { start: number; end: number } | null;
  /** What plays slightly differently in the target (pysar_core's Pasted.notes). */
  notes: string[];
  /** Why it wasn't pasted. */
  error: string | null;
}

/** Result of a paste. A successful paste is a single undoable edit. */
export type PasteResult = {
  sounds: PastedSound[];
  /** Undo label for the Edit menu, like "Paste 3 sounds". */
  description: string;
  dirty: boolean;
  editRevision: number;
} | {
  error: string;
  /** The target or source changed since planning (a stream's track layout no longer matches
      its sequence, say). Replanning may succeed. */
  changed?: boolean;
  /** With changed: the id of the archive that changed. */
  changedArchive?: string;
};

/** Per-sound paste progress (desktop.onPasteProgress), addressed by the paste's token. */
export interface PasteProgress {
  token: string;
  done: number;
  total: number;
  /** Source name of the sound being pasted. */
  current: string | null;
}

/** Drag pointer position in CSS px from the top left of the page the drag started in. Can be
    outside that page. */
export interface SoundDragPoint {
  x: number;
  y: number;
}

/** A drag from another window is over this one (desktop.onSoundDragOver). x and y are CSS px
    from this page's top left. */
export interface SoundDragOver {
  transfer: SoundTransfer;
  /** Source archive platform, for the ghost's badge. */
  platform: string;
  /** File family like JAudio2. A copy needs the target tab to share it. */
  family?: string;
  x: number;
  y: number;
}

/** A drag from another window was dropped on this one (desktop.onSoundsDropped). The page
    pastes into the tab under x and y, else the active tab. */
export interface SoundDrop {
  transfer: SoundTransfer;
  x: number;
  y: number;
}
