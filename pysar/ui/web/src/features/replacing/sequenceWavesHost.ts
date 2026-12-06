// The host calls of Replace waves: list the waves that a sequence sound
// plays, replace one of them with a file and play one to tell them apart.

import type { SequenceWaves } from "../../../shared/sequenceWaves";
import type { WavePlayback, WaveReplaceResult } from "../../../shared/waves";
import { host, hostOr } from "../../core/hostBridge";

export const getSequenceWaves = (id: string, soundId: number): Promise<SequenceWaves> =>
  host("getSequenceWaves", id, soundId);

/**
 * Ask for an audio file and replace a wave of a wave archive with it. The
 * host refuses when the archive isn't at revision anymore.
 */
export const replaceWave = (
  id: string,
  archiveIndex: number,
  waveIndex: number,
  revision: number,
): Promise<WaveReplaceResult> => host("replaceWave", id, archiveIndex, waveIndex, revision);

/** Play a wave once, in place of the wave that plays. */
export const playWave = (
  id: string,
  archiveIndex: number,
  waveIndex: number,
): Promise<WavePlayback | { error: string } | null> => hostOr("playWave", null, id, archiveIndex, waveIndex, false);

export const stopWave = (token: string): Promise<void> => hostOr("stopWave", undefined, token);
