// Host RPC calls for the Waves view and single-wave playback.

import type {
  ArchiveWave,
  WaveDeleteResult,
  WaveList,
  WavePlayback,
  WavePlaybackState,
  WavePreview,
  WaveReplaceResult,
} from "../../../shared/waves";
import { hostOr } from "../../core/hostBridge";

export const getWaves = (id: string): Promise<WaveList | null> => hostOr("getWaves", null, id);

export const getWave = (id: string, archiveIndex: number, waveIndex: number): Promise<ArchiveWave | null> =>
  hostOr("getWave", null, id, archiveIndex, waveIndex);

export const getWavePreview = (id: string, archiveIndex: number, waveIndex: number): Promise<WavePreview | null> =>
  hostOr("getWavePreview", null, id, archiveIndex, waveIndex);

/**
 * Play a wave in place of the playing one. With looping false, a wave that
 * loops plays once up to its loop end.
 */
export const playWave = (
  id: string,
  archiveIndex: number,
  waveIndex: number,
  looping: boolean,
): Promise<WavePlayback | { error: string } | null> => hostOr("playWave", null, id, archiveIndex, waveIndex, looping);

export const stopWave = (token?: string): Promise<void> =>
  hostOr("stopWave", undefined, ...(token === undefined ? [] : [token]));

/**
 * Let the wave of token loop on, or stop it at the end of the pass round its
 * loop that is heard now.
 */
export const setWaveLoop = (token: string, looping: boolean): Promise<void> =>
  hostOr("setWaveLoop", undefined, token, looping);

export const getWavePlayback = (): Promise<WavePlaybackState | null> => hostOr("getWavePlayback", null);

export const exportWaveFile = (id: string, archiveIndex: number, waveIndex: number): Promise<boolean> =>
  hostOr("exportWave", false, id, archiveIndex, waveIndex);

export const replaceWaveFile = (
  id: string,
  archiveIndex: number,
  waveIndex: number,
  revision?: number,
): Promise<WaveReplaceResult | null> =>
  hostOr("replaceWave", null, id, archiveIndex, waveIndex, ...(revision === undefined ? [] : [revision]));

/**
 * Delete a wave that nothing plays, as one edit. Pass the editRevision that
 * the page saw as revision. The host refuses when the archive changed since.
 */
export const deleteWaveFile = (
  id: string,
  archiveIndex: number,
  waveIndex: number,
  revision: number,
): Promise<WaveDeleteResult | null> => hostOr("deleteWave", null, id, archiveIndex, waveIndex, revision);

export const wavesHost = {
  playWave,
  stopWave,
  setWaveLoop,
  getWavePlayback,
};
