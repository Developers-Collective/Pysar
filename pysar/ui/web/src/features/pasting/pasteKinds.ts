import type { PasteSoundPlan } from "../../../shared/pasting";
import { renderedType } from "./transferWords";

/** Display order of sound types. */
export const KIND_ORDER = ["SEQ", "WAVE", "STRM"];
export const KIND_NAMES: Record<string, string> = { SEQ: "Sequence", WAVE: "Wave sound", STRM: "Stream" };

/**
 * The types a sound can be pasted as. Those are PasteSoundPlan.kinds, or only
 * the sound's own type when the plan doesn't list any.
 */
export function kindsOf(sound: PasteSoundPlan): readonly string[] {
  return sound.kinds?.length ? sound.kinds : [sound.soundType];
}

/**
 * The type a sound is pasted as by default. That is the sound's own type, or
 * its first kind when the target can't take the sound's own type.
 */
export function ownKind(sound: PasteSoundPlan): string {
  const kinds = kindsOf(sound);
  return kinds.includes(sound.soundType) ? sound.soundType : (kinds[0] ?? sound.soundType);
}

/**
 * The label of a type in a sound's Type menu. The sound's own type reads like
 * "SEQ (own)" and any other type like "Stream".
 *
 * Pass own as null for the bulk bar's menu. That menu sets the type of
 * several sounds at once.
 */
export function kindLabel(kind: string, own: string | null): string {
  if (kind === own) {
    return `${kind} (own)`;
  }

  return KIND_NAMES[kind] ?? kind;
}

/**
 * A type as a noun for a sentence, like "a stream". A type without a name
 * comes back lowercase and without "a".
 */
export function kindNoun(kind: string): string {
  const name = (KIND_NAMES[kind] ?? kind).toLowerCase();
  return KIND_NAMES[kind] ? `a ${name}` : name;
}

/** Hint under a sound that changes type. */
export function renderHint(kind: string): string {
  return renderedType(kindNoun(kind));
}
