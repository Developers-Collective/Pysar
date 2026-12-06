// Host RPC calls and event subscriptions for the sequence editor and keyboard.

import type { PlaybackState } from "../../../shared/playback";
import type {
  KeyboardNoteRequest,
  KeyboardNoteResult,
  KeyboardRequest,
  KeyboardResult,
  SequenceApplyRequest,
  SequenceApplyResult,
  SequenceDetails,
  SequenceError,
  SequenceOverview,
  SequenceScore,
  SequenceSource,
  SequenceValidation,
} from "../../../shared/sequences";
import { host, hostOr, on } from "../../core/hostBridge";

export const getSequenceDetails = (id: string, soundId: number): Promise<SequenceDetails | null> =>
  host("getSequenceDetails", id, soundId);

export const getSequenceOverview = (
  id: string,
  soundId: number,
  draft?: SequenceApplyRequest,
): Promise<SequenceOverview | { error: string } | null> =>
  hostOr("getSequenceOverview", null, id, soundId, ...(draft ? [draft] : []));

export const getSequenceScore = (
  id: string,
  soundId: number,
  draft?: SequenceApplyRequest,
): Promise<SequenceScore | { error: string } | null> =>
  hostOr("getSequenceScore", null, id, soundId, ...(draft ? [draft] : []));

export const getSequenceSource = (id: string, soundId: number): Promise<SequenceSource | SequenceError | null> =>
  host("getSequenceSource", id, soundId);

export const validateSequence = (
  id: string,
  soundId: number,
  source: string,
  focus?: string,
): Promise<SequenceValidation | null> => host("validateSequence", id, soundId, source, focus);

export const exportSequenceSource = (
  id: string,
  soundId: number,
  source: string,
  entryLabel?: string,
): Promise<boolean> => host("exportSequenceSource", id, soundId, source, ...(entryLabel ? [entryLabel] : []));

export const prepareSequencePreview = (
  id: string,
  soundId: number,
  request: SequenceApplyRequest,
): Promise<{ token: string } | { error: string } | null> => host("prepareSequencePreview", id, soundId, request);

export const applySequence = (
  id: string,
  soundId: number,
  request: SequenceApplyRequest,
): Promise<SequenceApplyResult | null> => host("applySequence", id, soundId, request);

export const setSequenceDraft = (id: string, soundId: number, dirty: boolean): Promise<void> =>
  host("setSequenceDraft", id, soundId, dirty);

export const sequenceKeyboard = (
  id: string,
  soundId: number,
  request: KeyboardRequest,
): Promise<KeyboardResult | null> => host("sequenceKeyboard", id, soundId, request);

export const pressKeyboardNote = (
  id: string,
  soundId: number,
  note: KeyboardNoteRequest,
): Promise<KeyboardNoteResult | null> => host("pressKeyboardNote", id, soundId, note);

export const releaseKeyboardNote = (voice: string): Promise<void> => host("releaseKeyboardNote", voice);

export const releaseKeyboardNotes = (): Promise<void> => host("releaseKeyboardNotes");

export const stopKeyboardNote = (voice: string): Promise<void> => host("stopKeyboardNote", voice);

export const preparePlayback = (id: string): Promise<void> => host("preparePlayback", id, null);

export const getPlaybackState = (): Promise<PlaybackState> => host("getPlaybackState");

export const onPlaybackState = (listener: (state: PlaybackState) => void): (() => void) =>
  on<PlaybackState>("desktop.playbackState", listener);

export const setEditorUndo = (state: { undo: boolean; redo: boolean } | null): Promise<void> =>
  hostOr("setEditorUndo", undefined, state);

export const onEditorUndo = (listener: (request: { redo: boolean }) => void): (() => void) =>
  on<{ redo: boolean }>("desktop.editorUndo", listener);
