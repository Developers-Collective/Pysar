import type { BankRegion, BankRegionEdit, BankStores, JAudioEffect } from "../../../shared/banks";
import { type Draft } from "../details/soundSettingsModel";
import { inRange } from "../details/wave/WaveFields";
import { playsToEnd, valueOf } from "./bankInspectorModel";
import { ENVELOPE, FULL, PARTS, SETTINGS } from "./bankRegionFields";
import { keepsRelease, tuneOf, tuneParts } from "./banksModel";
import { needsKey, needsNumber, needsRange } from "./banksWords";

/**
 * The edits that save the region form's draft, one per picked region. An
 * edit holds only the fields that differ from baseline.
 *
 * Returns the error for the first invalid field instead, like "The volume
 * needs a number."
 */
export function regionEdits(
  context: {
    baseline: Draft;
    regions: BankRegion[];
    picked: number[];
    stores: BankStores;
    effectsChanged: boolean;
    effects: JAudioEffect[] | null;
  },
  draft: Draft,
) {
  const { baseline, regions, picked, stores, effectsChanged, effects } = context;

  const touched = (key: string) => draft[key] !== baseline[key];
  const number = (key: string, label: string): number | string | undefined => {
    if (!touched(key)) {
      return undefined;
    }

    const value = valueOf(draft, key);
    if (value === null) {
      return key === "rootKey" ? needsKey(label) : needsNumber(label);
    }

    const spec = [...SETTINGS, ...ENVELOPE].find(each => each.key === key);
    if (spec && !inRange(value, spec)) {
      return needsRange(label, spec.kind === "int", spec.min ?? 0, spec.max ?? FULL);
    }

    return value;
  };
  const fields: Partial<BankRegionEdit> = {};
  const envelope: Record<string, number> = {};
  for (const [key, label, field] of [
    ["rootKey", "The root key", "rootKey"],
    ["volume", "The volume", "volume"],
    ["pan", "The pan", "pan"],
    ["surroundPan", "The surround pan", "surroundPan"],
    ["alternateAssign", "The key group", "alternateAssign"],
    ["interpolation", "The interpolation", "interpolation"],
  ] as const) {
    const value = number(key, label);
    if (typeof value === "string") {
      return value;
    }

    if (value !== undefined) {
      fields[field] = Math.round(value);
    }
  }
  for (const part of PARTS) {
    const value = number(`entry.${part}`, `The ${part}`);
    if (typeof value === "string") {
      return value;
    }

    if (value !== undefined) {
      envelope[part] = Math.round(value);
    }
  }
  if (touched("ignoresNoteOff") && typeof draft.ignoresNoteOff === "boolean") {
    fields.ignoresNoteOff = draft.ignoresNoteOff;
  }
  const semitones = number("semitones", "The tune");
  const cents = number("cents", "The fine tune");
  if (typeof semitones === "string") {
    return semitones;
  }

  if (typeof cents === "string") {
    return cents;
  }

  return regions.map((region, at) => {
    const edit: BankRegionEdit = { region: picked[at]!, ...fields };

    // A region that keeps no release gets no release in its edit.
    const parts = keepsRelease(stores, region, playsToEnd(draft))
      ? envelope
      : Object.fromEntries(Object.entries(envelope).filter(([part]) => part !== "release"));
    if (Object.keys(parts).length) {
      edit.envelope = parts;
    }
    if (effectsChanged && effects) {
      edit.effects = effects;
    }
    if (semitones !== undefined || cents !== undefined) {
      const own = tuneParts(region.tune);
      edit.tune = tuneOf(semitones ?? own.semitones, cents ?? own.cents);
    }
    return edit;
  });
}
