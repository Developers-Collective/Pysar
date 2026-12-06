// What the Replace waves sheet shows for each wave of a sequence sound: its
// length, whether a file can replace it and what names it across edits.

import type { SequenceWave } from "../../../shared/sequenceWaves";
import { HARDWARE_WAVE, NOT_IN_ARCHIVE } from "./sequenceWavesWords";

/** Where a wave is stored: a wave archive's index and the wave's index. */
export interface StoredWave {
  archive: number;
  index: number;
}

/**
 * Where a file can replace wave, or null for a wave that no wave archive
 * stores, like a PSG square of the DS.
 */
export function storedWave(wave: SequenceWave): StoredWave | null {
  const archive = wave.waveArchive?.index;
  if (wave.kind !== "wave" || archive === null || archive === undefined || wave.index === null) {
    return null;
  }

  return { archive, index: wave.index };
}

/** Why a file can't replace wave, or null when one can. */
export function replaceProblem(wave: SequenceWave): string | null {
  if (wave.kind !== "wave") {
    return HARDWARE_WAVE;
  }

  return storedWave(wave) ? wave.error : (wave.error ?? NOT_IN_ARCHIVE);
}

/**
 * A key that names the wave while the sheet is open, also after a replace
 * changed its length. Waves outside wave archives are named by their bank.
 */
export function waveKey(wave: SequenceWave): string {
  const stored = storedWave(wave);

  return stored ? `${stored.archive}/${stored.index}` : `bank ${wave.bankIndex}/${wave.number}`;
}

/** A wave's length in seconds, or null when its format isn't known. */
export function waveSeconds(wave: SequenceWave): number | null {
  return wave.sampleRate && wave.sampleCount !== null ? wave.sampleCount / wave.sampleRate : null;
}
