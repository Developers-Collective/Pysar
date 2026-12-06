// Editable WSD fields and conversion between wave locations and picker keys.

import type { WaveEntrySettings } from "../../../shared/soundSettings";
import type { EntryWave } from "../../../shared/waveSoundData";
import type { FieldSpec } from "../details/soundSettingsModel";

/** One numeric field, with the same limits as the host's WSD editor. */
export interface EntryField extends FieldSpec {
  key: keyof WaveEntrySettings;
  kind: "int" | "float";
}

export const entryFields: readonly EntryField[] = [
  { key: "pitch", label: "Pitch", kind: "float", min: 0.001, max: 16, step: 0.001 },
  { key: "volume", label: "Volume", kind: "int", min: 0, max: 255 },
  { key: "pan", label: "Pan", kind: "int" },
  { key: "surroundPan", label: "Surround pan", kind: "int" },
  { key: "originalKey", label: "Original key", kind: "int" },
  { key: "attack", label: "Attack", kind: "int" },
  { key: "hold", label: "Hold", kind: "int" },
  { key: "decay", label: "Decay", kind: "int" },
  { key: "sustain", label: "Sustain", kind: "int" },
  { key: "release", label: "Release", kind: "int" },
];

export const entryWaveKey = (wave: EntryWave | null): string => (wave ? `${wave.archive}/${wave.index}` : "");

/** Parse "2/7" as archive 2 and wave 7, or return null for an invalid key. */
export function entryWaveFromKey(key: string): EntryWave | null {
  if (!/^\d+\/\d+$/.test(key)) {
    return null;
  }

  const [archive, index] = key.split("/").map(Number);
  return archive !== undefined && index !== undefined ? { archive, index } : null;
}
