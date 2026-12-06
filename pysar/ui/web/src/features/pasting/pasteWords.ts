// What the paste sheet and its parts say: the heading, the buttons, the notes,
// the rows and the stream tracks panel. transferWords.ts holds what the
// sheet's models say. A few helpers here pick what the sheet shows, like a
// card's font size.

import type { PastedSound, PasteFidelity, PastePlan } from "../../../shared/pasting";
import { andList, count, plural } from "../../core/wording/words";
import {
  asksFidelity,
  asksSampleFormat,
  cantGoIn,
  choiceProblems,
  chosenGroups,
  includedChoices,
  layoutProblems,
  type SheetChoices,
  stackSounds,
} from "./pasteChoices";
import { KIND_NAMES } from "./pasteKinds";
import type { Progress, SheetState } from "./pasteSheetModel";
import type { LayoutProblem } from "./streamLayout";

/**
 * What a paste does. "port" rebuilds the sounds for another console. "copy"
 * puts them in another archive. "duplicate" copies them within their archive.
 */
export type PasteKind = "port" | "copy" | "duplicate";

export function pasteKind(plan: PastePlan): PasteKind {
  if (plan.mode === "port") {
    return "port";
  }

  return plan.source.id === plan.target.id ? "duplicate" : "copy";
}

interface PasteVerbs {
  now: string;
  doing: string;
  did: string;
}

export const VERBS: Record<PasteKind, PasteVerbs> = {
  port: { now: "Port", doing: "Porting", did: "Ported" },
  copy: { now: "Copy", doing: "Copying", did: "Copied" },
  duplicate: { now: "Duplicate", doing: "Duplicating", did: "Duplicated" },
};

/** Format the paste verb in three forms, like Port, Porting and Ported. */
export function pasteVerbs(plan: PastePlan): {
  now: string;
  doing: string;
  did: string;
} {
  return VERBS[pasteKind(plan)];
}

/** The name of a single sound, or a count like "3 sounds" for more. */
export function soundsPhrase(sounds: readonly { name: string }[]): string {
  const [first] = sounds;
  if (sounds.length === 1 && first) {
    return first.name;
  }

  if (sounds.length === 0) {
    return "no sounds";
  }

  return plural(sounds.length, "sound");
}

function into(plan: PastePlan, kind: PasteKind): string {
  if (kind === "port") {
    return ` to ${plan.target.platform}`;
  }

  if (kind === "copy") {
    return ` into ${plan.target.title}`;
  }

  return "";
}

/**
 * The sheet's heading, like "Port 3 sounds to Wii" or "Copied BGM_TITLE into
 * Sound".
 */
export function sheetTitle(state: SheetState, transfer: readonly { name: string }[]): string {
  if (state.phase === "planning") {
    return `Paste ${soundsPhrase(transfer)}`;
  }

  if (!state.plan || !state.choices) {
    return `Can't paste ${soundsPhrase(transfer)} here`;
  }

  const { plan } = state;
  const kind = pasteKind(plan);
  const verbs = VERBS[kind];
  const shown = stackSounds(plan, state.choices);
  if (state.phase === "ready") {
    return `${verbs.now} ${soundsPhrase(shown)}${into(plan, kind)}`;
  }

  if (state.phase === "running") {
    return `${verbs.doing} ${soundsPhrase(shown)}${into(plan, kind)}…`;
  }

  if (state.phase === "error") {
    return `Couldn't ${verbs.now.toLowerCase()} ${soundsPhrase(shown)}`;
  }

  const pasted = state.sounds.filter(sound => sound.newSoundId !== null);
  if (!pasted.length) {
    return `Couldn't ${verbs.now.toLowerCase()} ${soundsPhrase(state.sounds.length ? state.sounds : shown)}`;
  }

  const what =
    pasted.length === state.sounds.length
      ? soundsPhrase(pasted)
      : `${count(pasted.length)} of ${plural(state.sounds.length, "sound")}`;

  // Name the archive even for a port, since that's where the sounds are now.
  return `${verbs.did} ${what}${kind === "duplicate" ? "" : ` into ${plan.target.title}`}`;
}

/** The label of the sheet's main button: "Port", "Copy" or "Duplicate". */
export function confirmLabel(plan: PastePlan): string {
  return VERBS[pasteKind(plan)].now;
}

export function dragCaption(plan: PastePlan): string {
  return `Drag to ${VERBS[pasteKind(plan)].now.toLowerCase()}`;
}

/**
 * The caption under the sheet's arrow while it's ready, like "Drag to port".
 * When the paste can't go ahead, the caption names the problem.
 */
export function flowCaption(plan: PastePlan, choices: SheetChoices): string {
  if (cantGoIn(plan)) {
    return "Can't paste";
  }

  if (!includedChoices(plan, choices).length) {
    return "No sounds chosen";
  }

  if (choiceProblems(plan, choices).size) {
    return "Check the players";
  }

  if (layoutProblems(plan, choices).size) {
    return "Check the track layouts";
  }

  return dragCaption(plan);
}

/** Why the paste can't go ahead with the current choices, or null. */
export function readyNote(plan: PastePlan, choices: SheetChoices): string | null {
  if (cantGoIn(plan)) {
    return null;
  }

  if (!includedChoices(plan, choices).length) {
    return `Choose the sounds to ${VERBS[pasteKind(plan)].now.toLowerCase()}`;
  }

  const problems = choiceProblems(plan, choices).size;
  if (problems) {
    return problems === 1 ? "Enter a valid player name." : `Enter valid player names for ${plural(problems, "sound")}.`;
  }
  return layoutNote(plan, layoutProblems(plan, choices));
}

interface FidelityChoice {
  value: PasteFidelity;
  label: string;
  hint(platform: string): string;
}

export const FIDELITIES: readonly FidelityChoice[] = [
  {
    value: "semantic",
    label: "Same commands",
    hint: platform =>
      `Translates the notes and commands for the ${platform}. ` + "What it can't play comes as close as it can.",
  },
  {
    value: "output",
    label: "Same sound",
    hint: platform =>
      `Plays the original and the ${platform}'s translation and compares them. ` +
      "If they sound different, the sound plays a recording of the original instead.",
  },
];

export function hasOptions(plan: PastePlan, choices: SheetChoices): boolean {
  return plan.groups.length > 0 || asksFidelity(plan, choices) || asksSampleFormat(plan, choices);
}

/**
 * Summarize collapsed options in one line. Two options read like "2 groups,
 * Same sound" and three like "No groups, Same sound and PCM 16".
 */
export function optionsSummary(plan: PastePlan, choices: SheetChoices): string {
  const parts: string[] = [];
  if (plan.groups.length) {
    const groups = chosenGroups(plan, choices);
    const [group] = groups;
    parts.push(
      groups.length === 0
        ? "No groups"
        : groups.length === 1 && group !== undefined
          ? (plan.groups.find(each => each.index === group)?.name ?? "1 group")
          : `${groups.length} groups`,
    );
  }
  if (asksFidelity(plan, choices)) {
    parts.push(FIDELITIES.find(fidelity => fidelity.value === choices.fidelity)?.label ?? "");
  }
  if (asksSampleFormat(plan, choices)) {
    const format =
      choices.sampleFormat === null ? null : plan.sampleFormats.find(each => each.value === choices.sampleFormat);
    if (format) {
      parts.push(format.label);
    }
  }

  const shown = parts.filter(Boolean);
  return shown.length > 2 ? andList(shown) : shown.join(", ");
}

function layoutNote(plan: PastePlan, problems: ReadonlyMap<number, LayoutProblem>): string | null {
  if (!problems.size) {
    return null;
  }

  if (problems.size > 1) {
    return `Fix the track layouts for ${plural(problems.size, "stream")}.`;
  }

  const [[soundId, problem]] = [...problems] as [[number, LayoutProblem]];
  const name = plan.sounds.find(sound => sound.soundId === soundId)?.name ?? "A sound";
  return problem.kind === "nothing"
    ? `No tracks selected for ${name}. Select a track.`
    : `Too many stream tracks for ${name}. Remove tracks to fit ${plan.target.platform}.`;
}

/**
 * The font size of a card's name in px. Longer names get smaller text so they
 * fit on a few lines.
 */
export function cardNameSize(name: string): number {
  const length = name.length;
  return length <= 22 ? 10.5 : length <= 34 ? 9.5 : length <= 48 ? 8.5 : 8;
}

/**
 * What the drop well shows while the paste runs. The label counts the sound
 * in progress, so it reads "2 / 3" while the second sound is pasted.
 */
export function progressShown(progress: Progress): {
  fraction: number;
  label: string;
  current: string | null;
} {
  const total = Math.max(0, progress.total);
  const done = Math.max(0, Math.min(progress.done, total));
  const at = progress.current !== null ? Math.min(done + 1, total) : done;
  return { fraction: total ? done / total : 0, label: `${at} / ${total}`, current: progress.current };
}

export function resultCounts(sounds: readonly PastedSound[]): {
  pasted: number;
  failed: number;
  notes: number;
} {
  let pasted = 0;
  let failed = 0;
  let notes = 0;
  for (const sound of sounds) {
    if (sound.newSoundId !== null) {
      pasted++;
    } else {
      failed++;
    }
    notes += sound.notes.length;
  }
  return { pasted, failed, notes };
}

/**
 * The name of the type that a pasted sound became, like "Stream". Null when
 * the sound kept its own type or wasn't pasted.
 */
export function becameKind(sound: PastedSound, own: string | undefined): string | null {
  if (!sound.newKind || sound.newSoundId === null || sound.newKind === own) {
    return null;
  }

  return KIND_NAMES[sound.newKind] ?? sound.newKind;
}

export function copiedMessage(sounds: readonly { name: string }[]): string {
  return `Copied ${soundsPhrase(sounds)}`;
}

/**
 * The type that most of the sounds have, like "SEQ". It sets data-accent on
 * the sheet, the drag ghost and the copy toast. A tie goes to the type that
 * comes first. Null without sounds.
 */
export function accentKind(sounds: readonly { soundType: string }[]): string | null {
  const counts = new Map<string, number>();
  for (const { soundType } of sounds) {
    counts.set(soundType, (counts.get(soundType) ?? 0) + 1);
  }
  let best: string | null = null;
  let most = 0;
  for (const [kind, count] of counts) {
    if (count > most) {
      best = kind;
      most = count;
    }
  }
  return best;
}

// The sheet's rows, cards and panels

export const chosenLabel = (sounds: number): string => `${plural(sounds, "sound")} chosen`;
export const chosenCount = (sounds: number): string => `${count(sounds)} chosen`;

// The Groups pop-up button in Options

export const AUTOMATIC_GROUPS = "Automatic";
export const NO_GROUPS = "None";

/**
 * What the Groups pop-up button says, like "GROUP_BOOT and 2 more" or
 * "None". Groups that follow the players chosen start with "Automatic",
 * like "Automatic: GROUP_BOOT".
 */
export function groupsLabel(plan: PastePlan, choices: SheetChoices): string {
  const names = chosenGroups(plan, choices).map(
    index => plan.groups.find(each => each.index === index)?.name ?? `Group ${index}`,
  );
  const [first] = names;

  const shown = first === undefined ? "none" : names.length === 1 ? first : `${first} and ${names.length - 1} more`;
  if (choices.groups !== null) {
    return first === undefined ? NO_GROUPS : shown;
  }

  return `${AUTOMATIC_GROUPS}: ${shown}`;
}

/**
 * Label the target's default sample format, like "DSP ADPCM (the Wii's
 * default)".
 */
export const platformDefault = (label: string, platform: string): string => `${label} (the ${platform}'s default)`;

/**
 * Format the Sample format tooltip for converted sounds or fixed stream
 * layouts.
 */
export function sampleFormatTitle(otherType: boolean, formatHint: string | null): string | undefined {
  const parts = [otherType ? "For the sounds that become another type." : null, formatHint].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export const changedTitle = (what: string): string => `${what} changed`;

/**
 * Name the paste's Undo command in the Edit menu. Join the menu and command
 * names with a triangle separator. The sheet shows it once the paste is done.
 */
export const undoHint = (description: string): string => `Undo: Edit ▸ Undo ${description}`;
export const becameTitle = (kind: string): string => `It became ${kind}: it plays what it renders into`;
export const notesCount = (notes: number): string => plural(notes, "note");
export const includeLabel = (name: string): string => `Include ${name}`;
export const renamedTitle = (archive: string, name: string, newName: string): string =>
  `${archive} has something called ${name} already. It's called ${newName} there.`;
export const typeLabel = (name: string): string => `Type of ${name}`;
export const playerLabel = (name: string): string => `Player of ${name}`;
export const newPlayerLabel = (name: string): string => `New player's name for ${name}`;
export const cardTitle = (name: string, type: string, becomes: string | null): string =>
  becomes ? `${name} (${type}, becomes ${becomes})` : name;
export const moreCards = (more: number): string => `+${count(more)}`;
export const chosenOf = (chosen: number, all: number): string => `${count(chosen)} of ${count(all)}`;
export const andMore = (more: number): string => `and ${count(more)} more`;

// The stream tracks panel

export const loadingTracksLabel = (name: string): string => `Loading tracks for ${name}`;
export const TRACKS_FAILED = "Couldn't load the tracks.";
export const tracksLabel = (name: string): string => `Stream tracks for ${name}`;
export const removeColumnLabel = (place: number): string => `Remove stream track ${place}`;
export const removeColumnTitle = (place: number): string =>
  "Remove stream track " + place + ". Its tracks go into " + (place === 1 ? "the next one" : "stream track 1") + ".";
export const nextColumnTitle = (place: number, platform: string, limit: number): string =>
  "Stream track " + place + ": a track put here starts it. " + platform + " streams have " + count(limit) + " at most.";
export const playTrackLabel = (label: string): string => `Play ${label}`;
export const QUIET_TRACK = "It plays no notes";
export const quietTrackTitle = (label: string): string =>
  `${label}: it plays no notes. What it does to the others stays.`;
export const intoStreamLabel = (label: string): string => `${label} goes into the stream`;
export const whereLabel = (label: string): string => `Where ${label} goes`;
export const columnLabel = (place: number): string => `Stream track ${place}`;
export const newColumnLabel = (place: number): string => `New stream track ${place}`;
export const columnsHint = (limit: number): string => `Stereo tracks can fade independently. ${count(limit)} at most.`;

/** Describe a stream's loop and return point in the loop tooltip. */
export const loopBackTitle = (hint: string, end: string, start: string): string =>
  `${hint} It goes from ${end} back to ${start}.`;
export const noLoopTitle = (end: string): string => `The sequence doesn't loop. The stream ends at ${end}.`;
