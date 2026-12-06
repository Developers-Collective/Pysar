// The form model of a sound's settings in Details. The draft holds every field
// as text or a flag, keyed by path ("volume", "sound3d.flags", "tracks.0.pan",
// "entry.pitch"). buildPatch() turns the changed fields into the patch for the
// host. soundSpecs() lists the common fields.

import type { SettingLimits, SoundSettings } from "../../../shared/details";
import {
  ACTOR_PLAYER_HINT,
  DECAY_RATIO_HINT,
  DOPPLER_HINT,
  FRONT_BYPASS_HINT,
  GAME_SWITCHES,
  numberError,
  PAN_CURVES,
  PRIORITY_HINT,
  REMOTE_FILTER_HINT,
  USER_VALUE_HINT,
  userValueLabel,
  VOLUME_HINT,
  wholeNumberError,
  wholeNumbersError,
} from "./fieldWords";

export type Draft = Record<string, string | boolean>;

/** One setting's field: its label, the range it can store and its tooltip. */
export interface FieldSpec {
  key: string;
  label: string;
  kind: "int" | "float" | "bool";
  min?: number;
  max?: number;
  step?: number;
  hint?: string;

  /** Explain invalid values when the numeric range is not enough. */
  invalid?: string;

  /** Add a slider for values tried by ear, such as volume. */
  slider?: boolean;

  /** Also show hexadecimal notation for values such as bit flags. */
  hex?: boolean;
}

export const PAN_MODES = ["Dual", "Balance"];

export const DECAY_CURVES: Record<number, string> = { 1: "Logarithmic", 2: "Linear" };

/** One effect of 3D sound and its bit in sound3d.flags. */
export interface Sound3DEffect {
  bit: number;
  label: string;

  /** Whether a set bit turns the effect off, like the "not volume" bit. */
  setTurnsOff: boolean;
}

/**
 * What 3D sound can change. The game's flags turn the first four effects off
 * and the filter on. Details shows each one as what 3D sound affects.
 */
export const SOUND_3D_EFFECTS: readonly Sound3DEffect[] = [
  { bit: 1, label: "Volume", setTurnsOff: true },
  { bit: 2, label: "Pan", setTurnsOff: true },
  { bit: 4, label: "Surround pan", setTurnsOff: true },
  { bit: 8, label: "Priority", setTurnsOff: true },
  { bit: 16, label: "Filter", setTurnsOff: false },
];

/** Whether 3D sound applies effect, given the bits of sound3d.flags. */
export function applies3D(flags: number, effect: Sound3DEffect): boolean {
  const set = (flags & effect.bit) !== 0;
  return effect.setTurnsOff ? !set : set;
}

export const U32_MAX = 0xffffffff;

// Settings that don't change how a preview sounds. The player isn't restarted
// for them.
export const SILENT = new Set([
  "playerId",
  "playerPriority",
  "remoteFilter",
  "actorPlayerId",
  "userParams",
  "frontBypass",
  "sound3d",
  "channelPriority",
  "releasePriorityFix",
  "gameSwitches",
]);

/**
 * Flatten settings into a draft keyed by path. { sound3d: { flags: 3 } }
 * becomes { "sound3d.flags": "3" }. Flags stay booleans. Track channels and
 * null values are skipped.
 */
export function flatten(value: object, prefix = "", draft: Draft = {}): Draft {
  for (const [key, item] of Object.entries(value)) {
    const path = prefix + key;
    if (key === "channels" || item === null || item === undefined) {
      continue;
    }

    if (typeof item === "boolean") {
      draft[path] = item;
    } else if (typeof item === "number") {
      draft[path] = String(item);
    } else if (typeof item === "object") {
      flatten(item as object, `${path}.`, draft);
    }
  }
  return draft;
}

/**
 * The patch of the changed fields, or the error of the first changed field
 * that doesn't parse. The patch nests like the settings:
 * { volume: 100, sound3d: { flags: 2 }, tracks: [{ index: 0, pan: 64 }] }.
 */
export function buildPatch(
  specs: FieldSpec[],
  draft: Draft,
  baseline: Draft,
): { patch: Record<string, unknown> } | { error: string } {
  const patch: Record<string, unknown> = {};
  const values = new Map<string, number | boolean>();
  for (const spec of specs) {
    const value = parse(spec, draft[spec.key]);
    if (draft[spec.key] !== baseline[spec.key] && typeof value === "string") {
      return { error: value };
    }

    if (typeof value !== "string") {
      values.set(spec.key, value);
    }
  }
  for (const spec of specs) {
    if (draft[spec.key] === baseline[spec.key]) {
      continue;
    }

    const [first, second, third] = spec.key.split(".");
    if (first === "userParams" || first === "fxSends") {
      // Lists are sent whole, built from all their fields.
      const items = specs.filter(other => other.key.startsWith(`${first}.`)).map(other => values.get(other.key));
      if (items.some(item => typeof item !== "number")) {
        return { error: wholeNumbersError(spec.label) };
      }

      patch[first] = items;
    } else if (first === "tracks") {
      const tracks = (patch.tracks ??= []) as Record<string, unknown>[];
      let track = tracks.find(each => each.index === Number(second));
      if (!track) {
        tracks.push((track = { index: Number(second) }));
      }
      track[third!] = values.get(spec.key);
    } else if (second !== undefined) {
      ((patch[first!] ??= {}) as Record<string, unknown>)[second] = values.get(spec.key);
    } else {
      patch[first!] = values.get(spec.key);
    }
  }
  return { patch };
}

/** The value of a field's draft, or the error message for an invalid draft. */
export function parse(spec: FieldSpec, raw: string | boolean | undefined): number | boolean | string {
  if (spec.kind === "bool") {
    return Boolean(raw);
  }

  const text = String(raw ?? "").trim();
  const value = Number(text);
  const { min = 0, max = 127 } = spec;
  if (spec.kind === "int" && (!text || !Number.isInteger(value) || value < min || value > max)) {
    return spec.invalid ?? wholeNumberError(spec.label, min, max);
  }

  if (spec.kind === "float" && (!text || !Number.isFinite(value) || value < min || value > max)) {
    return spec.invalid ?? numberError(spec.label, min, max);
  }

  return value;
}

/**
 * The fields of the common sound settings that settings holds. A setting the
 * platform doesn't store is missing from settings and gets no field.
 */
export function soundSpecs(settings: SoundSettings, limits: SettingLimits): FieldSpec[] {
  const specs: FieldSpec[] = [
    { key: "volume", label: "Volume", kind: "int", max: 255, slider: true, hint: VOLUME_HINT },
    {
      key: "playerPriority",
      label: "Priority",
      kind: "int",
      max: limits.maxPriority ?? 127,
      slider: true,
      hint: PRIORITY_HINT,
    },
    { key: "playerId", label: "Player", kind: "int", max: U32_MAX },
    { key: "remoteFilter", label: "Remote filter", kind: "int", hint: REMOTE_FILTER_HINT },
    { key: "panMode", label: "Pan mode", kind: "int", max: PAN_MODES.length - 1 },
    { key: "panCurve", label: "Pan curve", kind: "int", max: PAN_CURVES.length - 1 },
    { key: "frontBypass", label: "Front speakers", kind: "bool", hint: FRONT_BYPASS_HINT },
    {
      key: "actorPlayerId",
      label: "Actor player",
      kind: "int",
      max: 3,
      hint: ACTOR_PLAYER_HINT,
    },
    { key: "sound3d.flags", label: "3D flags", kind: "int", max: U32_MAX },
    { key: "sound3d.decayCurve", label: "Decay curve", kind: "int", min: 1, max: 2 },
    {
      key: "sound3d.decayRatio",
      label: "Decay ratio",
      kind: "float",
      min: 0,
      max: 1,
      step: limits.decayRatioSteps ? 1 / limits.decayRatioSteps : 0.01,
      hint: DECAY_RATIO_HINT,
    },
    { key: "sound3d.dopplerFactor", label: "Doppler factor", kind: "int", max: 255, hint: DOPPLER_HINT },
    ...(settings.userParams ?? []).map(
      (_, index): FieldSpec => ({
        key: `userParams.${index}`,
        label: userValueLabel(index),
        kind: "int",
        max: U32_MAX,
        hex: true,
        hint: USER_VALUE_HINT,
      }),
    ),
    {
      key: "gameSwitches",
      label: "Game switches",
      kind: "int",
      max: limits.gameSwitches ?? U32_MAX,
      hex: true,
      hint: GAME_SWITCHES,
    },
  ];
  return specs.filter(spec => has(settings, spec.key));
}

export function has(settings: object, key: string): boolean {
  let value: unknown = settings;
  for (const part of key.split(".")) {
    if (value === null || typeof value !== "object") {
      return false;
    }

    value = (value as Record<string, unknown>)[part];
  }
  return value !== undefined && value !== null;
}

/** Edit state and actions for a settings form's Apply and Reset controls. */
export interface FormState {
  id: string;
  changed: boolean;
  busy: boolean;
  error: string;
  message: string;
  reset(): void;

  /** Technical error text for the Details disclosure. */
  errorDetails?: string;
}
