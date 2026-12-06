// Host RPC calls for the Details sidebar: archive info, stream/wave/sequence
// settings, stream regions and per-sound change discard.

import type { RecordingUses } from "../../../shared/altoStructure";
import type { ArchiveInfo, GameInfo } from "../../../shared/archiveInfo";
import type {
  StreamDetails,
  StreamEditResult,
  StreamEntryPatch,
  WaveDetails,
  WaveEditResult,
  WaveEntryPatch,
} from "../../../shared/archives";
import type { DiscardResult, SoundChanges } from "../../../shared/changes";
import type { StreamExport, StreamRegionEdit, StreamRegionsResult, StreamReplaceResult } from "../../../shared/details";
import type {
  SequenceDetails,
  SequenceEditResult,
  SequenceEntryPatch,
  SequenceOverview,
} from "../../../shared/sequences";
import { host, hostOr } from "../../core/hostBridge";

export const getArchiveInfo = (id: string): Promise<ArchiveInfo | null> => hostOr("getArchiveInfo", null, id);

export const getGameInfo = (id: string, soundId: number): Promise<GameInfo | null> =>
  hostOr("getGameInfo", null, id, soundId);

export const getRecordingUses = (id: string, soundId: number): Promise<RecordingUses> =>
  hostOr("getRecordingUses", { available: false }, id, soundId);

export const getStreamDetails = (id: string, soundId: number): Promise<StreamDetails | null> =>
  host("getStreamDetails", id, soundId);

export const editStreamEntry = (
  id: string,
  soundId: number,
  patch: StreamEntryPatch,
): Promise<StreamEditResult | null> => host("editStreamEntry", id, soundId, patch);

export const editStreamRegions = (
  id: string,
  soundId: number,
  change: StreamRegionEdit,
  revision?: number,
): Promise<StreamEditResult | null> => host("editStreamRegions", id, soundId, change, revision);

export const addStreamRegionsFromFile = (
  id: string,
  soundId: number,
  path?: string,
): Promise<StreamRegionsResult | null> => host("addStreamRegionsFromFile", id, soundId, path);

export const exportStreamRegions = (id: string, soundId: number): Promise<StreamExport | null> =>
  hostOr("exportStreamRegions", null, id, soundId);

export const prepareRegionPreview = (
  id: string,
  soundId: number,
  start: number,
  end: number,
): Promise<{ token: string } | { error: string }> => host("prepareRegionPreview", id, soundId, start, end);

export const replaceStreamAudio = (
  id: string,
  soundId: number,
  revision: number,
  codec: number | null,
): Promise<StreamReplaceResult | null> => hostOr("replaceStreamAudio", null, id, soundId, revision, codec);

export const getWaveDetails = (id: string, soundId: number): Promise<WaveDetails | null> =>
  host("getWaveDetails", id, soundId);

export const editWaveEntry = (id: string, soundId: number, patch: WaveEntryPatch): Promise<WaveEditResult | null> =>
  host("editWaveEntry", id, soundId, patch);

export const getSequenceDetails = (id: string, soundId: number): Promise<SequenceDetails | null> =>
  host("getSequenceDetails", id, soundId);

/**
 * Fetch a sequence sound's overview: its tracks, notes and length.
 *
 * Pass variation, the ID of one of the variations in the player's picker, to
 * get what that variation plays. Without it the overview shows the sound the
 * way the game starts it.
 */
export const getSequenceOverview = (
  id: string,
  soundId: number,
  variation?: string,
): Promise<SequenceOverview | { error: string } | null> =>
  hostOr("getSequenceOverview", null, id, soundId, ...(variation ? [null, variation] : []));

export const editSequenceEntry = (
  id: string,
  soundId: number,
  patch: SequenceEntryPatch,
): Promise<SequenceEditResult | null> => host("editSequenceEntry", id, soundId, patch);

export const getSoundChanges = (id: string, soundId: number): Promise<SoundChanges | null> =>
  hostOr("getSoundChanges", null, id, soundId);

export const discardSoundChanges = (id: string, soundId: number, revision: number): Promise<DiscardResult | null> =>
  host("discardSoundChanges", id, soundId, revision);
