// Sound playback types. Python plays audio itself (pysar/ui/playback/previews.py). The page
// controls it and follows desktop.playbackState events.
export interface MissingStream { storedPath: string | null; resolvedPath: string | null }
export interface PreviewError { error: string; missingStream?: MissingStream }
export type StreamLocationMode = "file" | "folder";
export interface StreamFolderResult { matched: number; total: number; ambiguous: number; currentResolved: boolean }
export type StreamLocationResult = true | StreamFolderResult | PreviewError | null;

/** What of a sound to play.

    sequenceDraft is a token from desktop.prepareSequencePreview that plays an editor draft in place
    of the sequence. It combines with tracks and variation. eventPreview and eventLive are Alto
    event tokens and exclude everything else. */
export interface PreviewSelection { tracks?: number[]; variation?: string; sequenceDraft?: string; eventPreview?: string; eventLive?: string }
export interface PreviewOptions {
  kind: "none" | "tracks" | "variations";
  /** A stream's or sequence's tracks. Sequence tracks combine with a variation. */
  tracks: { id: number; label: string; channels: number[] }[];
  variations: { id: string; label: string; description: string }[];
  /** False while the host is still looking. A desktop.previewOptions event brings the rest. */
  complete: boolean;
}

/** Options found after getPreviewOptions answered. sequenceDraft is set if they're a draft's. */
export interface PreviewOptionsUpdate { documentId: string; soundId: number; options: PreviewOptions; sequenceDraft?: string }

export function validPreviewSelection(value: unknown): value is PreviewSelection {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const selection = value as PreviewSelection;
  if (Object.keys(selection).some(key => key !== "tracks" && key !== "variation" && key !== "sequenceDraft" && key !== "eventPreview" && key !== "eventLive")) return false;
  if (selection.eventPreview !== undefined || selection.eventLive !== undefined) {
    const token = selection.eventPreview ?? selection.eventLive;
    if (!(typeof token === "string" && /^[a-f0-9-]{36}$/.test(token))) return false;
    if ((selection.eventLive !== undefined && selection.eventPreview !== undefined) || selection.sequenceDraft !== undefined || selection.variation !== undefined || selection.tracks !== undefined) return false;
  }
  if (selection.sequenceDraft !== undefined && !(typeof selection.sequenceDraft === "string" && /^[a-f0-9-]{36}$/.test(selection.sequenceDraft))) return false;
  return (selection.tracks === undefined || (Array.isArray(selection.tracks) && selection.tracks.length > 0 && selection.tracks.length <= 32 &&
    selection.tracks.every(index => Number.isSafeInteger(index) && index >= 0 && index < 32))) &&
    (selection.variation === undefined || (typeof selection.variation === "string" && selection.variation.length <= 100));
}

export interface PreviewLoop {
  kind: "sequence" | "region" | "repeat";
  start: number | null;
  end: number | null;
  oneShotDuration?: number | null;
  /** The sound ends on held notes, like a length-0 note on a looping wave. The game plays
      them until it stops the sound. The duration covers one pass and Loop keeps them held. */
  holds?: boolean;
}

/** The track's held keys as a 128-bit mask, little-endian hex */
export interface PreviewNoteTrack { track: number; keys: string }

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "ended" | "error";

export interface PlaybackState {
  /** Every play, seek and stop starts a new revision. States with an older one are stale. */
  revision: number;
  documentId: string | null;
  soundId: number | null;
  status: PlaybackStatus;
  /** Seconds, never past duration */
  position: number;
  /** null until the host has timed the sound, or if it can't */
  duration: number | null;
  /** The host is still timing the sound */
  timing: boolean;
  loop: PreviewLoop | null;
  looping: boolean;
  error: string;
  /** The error is that pysar_core can't play this sound yet. The player bar shows it quietly. */
  unsupported?: boolean;
  missingStream: MissingStream | null;
  /** Keys held at the current position, as a PreviewNoteTrack.keys mask. noteTracks splits them per track. */
  notes: string;
  noteTracks: PreviewNoteTrack[];
}
