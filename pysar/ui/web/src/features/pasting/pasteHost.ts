// Host RPC calls and events for sound copy, paste and cross-window drags.

import type { SoundRow } from "../../../shared/archives";
import type { SoundDragOutEnd } from "../../../shared/dragging";
import type {
  PasteOptions,
  PastePlan,
  SequenceTracks,
  SoundDragOver,
  SoundDragPoint,
  SoundDrop,
  SoundTransfer,
} from "../../../shared/pasting";
import type { DragOutHost } from "../../core/drops/dragOut";
import { host, hostOr, on } from "../../core/hostBridge";

// Drag RPCs run chained in order. Cap each call so a hung response never
// wedges subsequent pointer moves or drops.
export const HOST_CALL_WAIT_MS = 5000;

export function inTime<T>(call: Promise<T>, late: T): Promise<T> {
  let timer = 0;
  const waited = new Promise<T>(resolve => {
    timer = window.setTimeout(() => resolve(late), HOST_CALL_WAIT_MS);
  });

  return Promise.race([call, waited]).finally(() => window.clearTimeout(timer));
}

export const onCopySoundsRequested = (listener: (request: { id: string | null }) => void): (() => void) =>
  on<{ id: string | null }>("desktop.copySoundsRequested", listener);

export const onPasteSoundsRequested = (listener: (request: { id: string | null }) => void): (() => void) =>
  on<{ id: string | null }>("desktop.pasteSoundsRequested", listener);

export const copySounds = (transfer: SoundTransfer): Promise<void> => hostOr("copySounds", undefined, transfer);

export const getCopiedSounds = (): Promise<SoundTransfer | null> => hostOr("getCopiedSounds", null);

export const planPaste = (id: string, transfer: SoundTransfer): Promise<PastePlan | { error: string }> =>
  host("planPaste", id, transfer);

export const startPasteJob = (
  targetId: string,
  transfer: SoundTransfer,
  options: PasteOptions,
  editRevision: number,
  sourceRevision: number,
): Promise<{ jobId: string } | { error: string }> =>
  host("startPasteJob", targetId, transfer, options, editRevision, sourceRevision);

export const getSequenceTracks = (id: string, soundId: number): Promise<SequenceTracks | { error: string }> =>
  host("getSequenceTracks", id, soundId);

export const getSoundRow = (id: string, soundId: number): Promise<SoundRow | null> => host("getSoundRow", id, soundId);

export const moveSoundDrag = (transfer: SoundTransfer, point: SoundDragPoint | null): Promise<void> =>
  inTime(hostOr("moveSoundDrag", undefined, transfer, point), undefined).catch(() => {});

export const dropSounds = (transfer: SoundTransfer, point: SoundDragPoint): Promise<boolean> =>
  inTime(hostOr("dropSounds", false, transfer, point), false).catch(() => false);

export const onSoundDragOver = (listener: (over: SoundDragOver | null) => void): (() => void) =>
  on<SoundDragOver | null>("desktop.soundDragOver", listener);

export const onSoundsDropped = (listener: (drop: SoundDrop) => void): (() => void) =>
  on<SoundDrop>("desktop.soundsDropped", listener);

export const dragOutHost: DragOutHost = {
  dragSoundsOut: (archiveId, soundIds, label) => hostOr("dragSoundsOut", false, archiveId, soundIds, label),
  onSoundDragOutMove: listener => on<SoundDragPoint | null>("window.dragOutMoved", listener),
  onSoundDragOutEnd: listener => on<SoundDragOutEnd>("window.dragOutEnded", listener),
};
