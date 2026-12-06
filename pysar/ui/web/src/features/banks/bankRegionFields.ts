// Field definitions for editing bank regions in Details. Each definition
// supplies a label, value limits and explanatory text.

import { type FieldSpec } from "../details/soundSettingsModel";
import { ENVELOPE_HINTS, REGION_HINTS } from "./banksWords";

// A region's full volume, shown as 100%. Volume goes up to 255.
export const FULL = 127;

// A region's pan in the middle. Pan goes from 0 to 127.
export const MIDDLE = 64;

// The tune slider's range each way, in semitones.
export const OCTAVE = 12;

export const SETTINGS: FieldSpec[] = [
  { key: "rootKey", label: "Root key", kind: "int", hint: REGION_HINTS.rootKey },
  { key: "semitones", label: "Tune", kind: "float", step: 1, min: -48, max: 48, hint: REGION_HINTS.semitones },
  { key: "cents", label: "Fine tune", kind: "float", min: -100, max: 100, step: 1, hint: REGION_HINTS.cents },
  { key: "volume", label: "Volume", kind: "int", max: 255, hint: REGION_HINTS.volume },
  { key: "pan", label: "Pan", kind: "int", hint: REGION_HINTS.pan },
  { key: "surroundPan", label: "Surround pan", kind: "int", hint: REGION_HINTS.surroundPan },
  { key: "alternateAssign", label: "Key group", kind: "int", hint: REGION_HINTS.alternateAssign },
];

export const ENVELOPE: FieldSpec[] = [
  { key: "entry.attack", label: "Attack", kind: "int", hint: ENVELOPE_HINTS.attack },
  { key: "entry.hold", label: "Hold", kind: "int", hint: ENVELOPE_HINTS.hold },
  { key: "entry.decay", label: "Decay", kind: "int", hint: ENVELOPE_HINTS.decay },
  { key: "entry.sustain", label: "Sustain", kind: "int", hint: ENVELOPE_HINTS.sustain },
  { key: "entry.release", label: "Release", kind: "int", hint: ENVELOPE_HINTS.release },
];

export const PARTS = ["attack", "hold", "decay", "sustain", "release"] as const;

// The interpolations that 3DS, Wii U and Switch banks store. A region stores
// the index. Keep in sync with INTERPOLATION_* in pysar_core's nw/bnk.py.
export const INTERPOLATIONS = ["Polyphase", "Linear", "None"];
