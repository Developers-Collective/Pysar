import type { PasteSoundPlan } from "../../shared/pasting";

/** Display order of sound types. */
export const KIND_ORDER = ["SEQ", "WAVE", "STRM"];
export const KIND_NAMES: Record<string, string> = { SEQ: "Sequence", WAVE: "Wave sound", STRM: "Stream" };

/** PasteSoundPlan.kinds, or just its own type if the plan doesn't say. */
export function kindsOf(sound: PasteSoundPlan): readonly string[] {
  return sound.kinds?.length ? sound.kinds : [sound.soundType];
}

/** The default kind: its own type, or kinds[0] if the target can't take its own. */
export function ownKind(sound: PasteSoundPlan): string {
  const kinds = kindsOf(sound);
  return kinds.includes(sound.soundType) ? sound.soundType : kinds[0] ?? sound.soundType;
}

/** Type menu label: "SEQ (own)" for its own type, else "Stream". Pass own null for the bulk menu. */
export function kindLabel(kind: string, own: string | null): string {
  if (kind === own) return `${kind} (own)`;
  return KIND_NAMES[kind] ?? kind;
}

/** Like "a stream". */
export function kindNoun(kind: string): string {
  const name = (KIND_NAMES[kind] ?? kind).toLowerCase();
  return KIND_NAMES[kind] ? `a ${name}` : name;
}

/** Hint under a sound that changes type. */
export function renderHint(kind: string): string {
  return `Plays what it renders into, as ${kindNoun(kind)}`;
}
