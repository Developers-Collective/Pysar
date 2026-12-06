// WSD settings stay as text until Apply validates the changed fields. An
// untouched pitch keeps its stored precision even when the field rounds it.

import type { WaveEntrySettings } from "../../../shared/soundSettings";
import type { EntryPatch } from "../../../shared/waveSoundData";
import { type Draft, parse } from "../details/soundSettingsModel";
import type { Slider } from "../details/wave/WaveFields";
import { type EntryField, entryFields } from "./wsdModel";

// The pitch slider reaches one octave on either side of the original pitch.
const OCTAVE = 12;

export const soundFields = entryFields.filter(field => ["pitch", "volume", "pan"].includes(field.key));
export const noteFields = entryFields.filter(field => ["surroundPan", "originalKey"].includes(field.key));
export const envelopeFields = entryFields.filter(field =>
  ["attack", "hold", "decay", "sustain", "release"].includes(field.key),
);

/**
 * Prepare field text, rounding stored floats such as 0.899999976 to 0.9.
 *
 * Null settings produce empty text for every field.
 */
export function entryDraft(settings: WaveEntrySettings | null): Draft {
  return Object.fromEntries(
    entryFields.map(({ key }) => [key, settings ? String(Number(settings[key].toPrecision(6))) : ""]),
  );
}

/**
 * Validate fields changed from baseline and return their patch or first error.
 *
 * Only keys listed in stored are included. Pass the keys the WSD format stores.
 */
export function entrySettingsPatch(
  draft: Draft,
  baseline: Draft,
  stored: readonly string[],
): { patch: EntryPatch } | { error: string } {
  const patch: EntryPatch = {};
  for (const field of entryFields) {
    if (!stored.includes(field.key) || draft[field.key] === baseline[field.key]) {
      continue;
    }

    const value = parse(field, draft[field.key]);
    if (typeof value === "string") {
      return { error: value };
    }

    if (typeof value === "number") {
      patch[field.key] = value;
    }
  }

  return { patch };
}

/** Sliders use semitones for pitch and raw values for other settings. */
export function entrySlider(field: EntryField): Slider {
  if (field.key === "pitch") {
    return {
      min: -OCTAVE,
      max: OCTAVE,
      mark: 0,
      at: value => OCTAVE * Math.log2(Math.max(0.001, value)),
      value: place => String(Number((2 ** (Math.round(place) / OCTAVE)).toPrecision(6))),
    };
  }

  return {
    min: field.min ?? 0,
    max: field.max ?? 127,
    mark: field.key === "pan" ? 64 : field.key === "volume" ? 127 : 0,
    fill: field.key === "volume" ? 0 : undefined,
    at: value => value,
    value: place => String(Math.round(place)),
  };
}
