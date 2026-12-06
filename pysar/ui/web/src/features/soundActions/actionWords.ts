// Words for the actions on sounds: right-click menu titles, the delete sheet,
// toasts and Find usages. A sound is named by its ID and name, like #117
// STRM_N_CIRCUIT1_N, and every effect is given as a count.

import { commandSpec, titleOf } from "../../core/commands/commandTable";
import { count, noun, plural, soundLabel } from "../../core/wording/words";
import type { DeletePlan, SoundRef, SoundUsages } from "./soundActionsHost";

/** Format a sound's ID and name, like "#117 STRM_N_CIRCUIT1_N". */
export const labelOf = (sound: { soundId: number; name: string }): string => soundLabel(sound.soundId, sound.name);

/** Format one sound by its label or several sounds as a count. */
const sounds = (list: readonly SoundRef[]): string =>
  list.length === 1 ? labelOf(list[0]!) : plural(list.length, "sound");

export const replaceTitle = (type: string): string => (type === "SEQ" ? "Replace notes…" : "Replace audio…");

// The toolbar button's name. It stays the same for every kind of sound.
export const REPLACE_NAME = "Replace…";

// The toolbar button's hint on a sequence. Its menu offers both.
export const REPLACE_EITHER = "Replace notes or waves…";
export const REPLACE_WAVES = "Replace waves…";

export const REPLACE_SUB = "Keeps its name and ID";

export const exportTitle = (selected: number): string =>
  selected > 1 ? `Export ${count(selected)} sounds…` : "Export…";

export const deleteTitle = (selected: number): string =>
  selected > 1 ? `Delete ${count(selected)} sounds…` : "Delete…";

const duplicateTitle = (selected: number): string =>
  selected > 1 ? `Duplicate ${count(selected)} sounds` : "Duplicate";

/**
 * Return a sound command's title in the right-click menu, like "Duplicate 3
 * sounds" when three sounds are selected.
 *
 * soundType is the kind of the selected sound, like "SEQ". It picks between
 * Replace notes and Replace audio.
 */
export function soundMenuTitle(id: string, selected: number, soundType: string): string {
  switch (id) {
    case "file.exportSounds":
      return exportTitle(selected);
    case "sound.duplicate":
      return duplicateTitle(selected);
    case "sound.delete":
      return deleteTitle(selected);
    case "sound.replace":
      return replaceTitle(soundType);
    default:
      return titleOf(commandSpec(id), "windows");
  }
}

// How Convert names each sound type.
const KIND_NOUNS: Record<string, string> = {
  SEQ: "a sequence",
  STRM: "a stream",
  WAVE: "a wave sound",
};

/** Label a Convert choice, like "Make it a stream". */
export const changeKindTitle = (kind: string): string => `Make it ${KIND_NOUNS[kind] ?? kind}`;

export const noKindChange = (label: string): string => `${label} can't change its type in this archive.`;

/**
 * Return the delete sheet's title, like "Delete #5 SE_UI_PAGE_NEXT? 6,775
 * sounds after it get new IDs."
 */
export function deleteSheetTitle(plan: Pick<DeletePlan, "count" | "first" | "renumbered">): string {
  const what = plan.count === 1 ? labelOf(plan.first) : plural(plan.count, "sound");
  const after = plan.count === 1 ? "it" : "them";
  if (!plan.renumbered) {
    return `Delete ${what}? No other sound gets a new ID.`;
  }

  if (plan.renumbered === 1) {
    return `Delete ${what}? 1 sound after ${after} gets a new ID.`;
  }

  return `Delete ${what}? ${count(plan.renumbered)} sounds after ${after} get new IDs.`;
}

/**
 * Preview ID changes with each sound's name and an arrow between its old and
 * new IDs. If the preview omits sounds, append an ellipsis and their count.
 */
export function renumberLines(plan: Pick<DeletePlan, "preview" | "renumbered">): string[] {
  const lines = plan.preview.map(each => `${each.name} #${each.from} → #${each.to}`);
  const rest = plan.renumbered - plan.preview.length;
  if (rest > 0) {
    lines.push(`… and ${count(rest)} more`);
  }

  return lines;
}

/**
 * Return the line under the delete sheet's silence choice, like "#5 plays
 * nothing. Every other ID stays."
 */
export function silenceSub(plan: Pick<DeletePlan, "count" | "first">): string {
  if (plan.count === 1) {
    return `#${plan.first.soundId} plays nothing. Every other ID stays.`;
  }

  return "They play nothing. Every ID stays.";
}

export const silenceTitle = (selected: number): string =>
  selected === 1 ? "Silence it instead" : "Silence them instead";
export const RENUMBER_SUB = "Only if you also update the game's code that plays sounds by ID.";

/**
 * Return the delete sheet's primary button: "Delete and renumber 6,775", or
 * "Delete" when no sound gets a new ID.
 */
export const renumberButton = (renumbered: number): string =>
  renumbered ? `Delete and renumber ${count(renumbered)}` : "Delete";

// Leads the list of files that the delete leaves unused.
export const UNUSED_LEAD = "Nothing uses these afterwards. They stay in the archive.";

export const renamedToast = (sound: { soundId: number; name: string }): string =>
  `Renamed #${sound.soundId} to ${sound.name}.`;
export const deletedToast = (list: readonly SoundRef[]): string => `Deleted ${sounds(list)}.`;
export const addedToast = (list: readonly SoundRef[]): string => `Added ${sounds(list)}. No game sound moved.`;

export function silencedToast(list: readonly SoundRef[]): string {
  if (list.length === 1) {
    return `Silenced ${labelOf(list[0]!)}. It keeps its ID.`;
  }

  return `Silenced ${count(list.length)} sounds. They keep their IDs.`;
}

/**
 * Return what Find usages says when nothing else uses a sound, like "#117 is
 * in no group, and no other sound plays its stream file."
 */
export const noUsages = (usages: Pick<SoundUsages, "soundId" | "plays">): string =>
  `#${usages.soundId} is in no group, and no other sound plays its ${usages.plays}.`;

/**
 * Return the heading over the sounds that play the same content, like "Plays
 * the same stream file". plays is "stream file", "wave" or "sequence".
 */
export const sharingHeading = (plays: string): string => `Plays the same ${plays}`;

// The file that holds what a sound plays, by SoundUsages.plays.
const PLAYED_FILES: Record<string, string> = {
  "stream file": "stream file",
  wave: "wave sound file",
  sequence: "sequence file",
};

/**
 * Return the count of the other sounds in a shared file, like "Its sequence
 * file holds 120 other sounds." Return null when sharing lists them all.
 */
export function fileSoundsLine(usages: Pick<SoundUsages, "fileSounds" | "sharing" | "plays">): string | null {
  if (usages.fileSounds <= usages.sharing.length) {
    return null;
  }

  const file = PLAYED_FILES[usages.plays] ?? "sequence file";

  return `Its ${file} holds ${count(usages.fileSounds)} other ${noun(usages.fileSounds, "sound")}.`;
}

/** Label Find usages, like "Usages of #117 STRM_N_CIRCUIT1_N". */
export const usagesLabel = (label: string): string => `Usages of ${label}`;
export const SELECT_IN_LIST = "Select it in the list";
