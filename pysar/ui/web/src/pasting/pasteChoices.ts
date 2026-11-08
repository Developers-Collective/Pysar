import type { PasteOptions, PastePlan, PasteSoundChoice, PasteSoundPlan, PasteFidelity } from "../../shared/pasting";
import { kindsOf, ownKind } from "./pasteKinds";
import { choicePlays, defaultPlayer, newPlayerProblem, samePlayer, suggestionFor, type PlayerChoice } from "./pastePlayers";
import type { LayoutAction, SoundsAction } from "./pasteSheetModel";
import {
  fittedLayout, laysOutTracks, layoutProblem, sameLayout, streamTrackLimit, streamTracksOf, type LayoutProblem, type StreamLayout,
} from "./streamLayout";

// The paste sheet's choices and what follows from them. Covers defaults and carrying choices
// across replans. Also groups, validation and the PasteOptions sent to the host. Updates
// return the same object when nothing changed so unchanged rows don't re-render.

/** The sheet's choice for one sound of the plan. */
export interface SoundChoice {
  soundId: number;
  /** Ignored for blocked sounds. */
  include: boolean;
  player: PlayerChoice;
  /** The user picked the player by hand. A later type change keeps it if it plays that type,
      instead of switching to the type's suggested player. */
  playerPicked: boolean;
  /** One of its PasteSoundPlan.kinds. */
  kind: string;
  /** The user's stream layout for a sequence. Absent means all in one. Kept while the type is
      something else, in case the user switches back to a stream. */
  layout?: StreamLayout;
}

/** Per-sound choices in plan order, plus the global options. */
export interface SheetChoices {
  sounds: SoundChoice[];
  /** The user's groups, or null to follow the chosen players (autoGroups). */
  groups: number[] | null;
  fidelity: PasteFidelity;
  /** A non-default entry of plan.sampleFormats, or null for the default (the first). */
  sampleFormat: string | null;
}

function defaultSoundChoice(plan: PastePlan, sound: PasteSoundPlan): SoundChoice {
  return { soundId: sound.soundId, include: true, player: defaultPlayer(plan, sound), playerPicked: false, kind: ownKind(sound) };
}

/** Defaults: own type, suggested player, automatic groups, semantic fidelity, default format. */
export function defaultChoices(plan: PastePlan): SheetChoices {
  return { sounds: plan.sounds.map(sound => defaultSoundChoice(plan, sound)), groups: null, fidelity: "semantic", sampleFormat: null };
}

/** Carries earlier choices over to a new plan.

    Sounds match by id and name, falling back to name. Players and groups are matched by name
    against chosenWith, the plan the choices were made with. Anything the new plan lacks is
    dropped. New sounds get defaults, as do sounds whose kept player can't play their kind. */
export function keptChoices(choices: SheetChoices | null, plan: PastePlan, chosenWith: PastePlan | null = plan): SheetChoices {
  if (!choices) return defaultChoices(plan);
  const before = chosenWith ?? plan;
  const byKey = new Map<string, SoundChoice>();
  const byName = new Map<string, SoundChoice>();
  before.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    if (!choice || choice.soundId !== sound.soundId) return;
    byKey.set(`${sound.soundId}\u0000${sound.name}`, choice);
    if (!byName.has(sound.name)) byName.set(sound.name, choice);
  });
  const sounds = plan.sounds.map(sound => {
    const fallback = defaultSoundChoice(plan, sound);
    const was = byKey.get(`${sound.soundId}\u0000${sound.name}`) ?? byName.get(sound.name);
    if (!was) return fallback;
    const kind = kindsOf(sound).includes(was.kind) ? was.kind : fallback.kind;
    const player = typeof was.player === "number" ? sameIn(plan.players, before.players, was.player) : keptNew(plan, before, was.player);
    // Refit the layout to the new target's track limit.
    const layout = was.layout && sound.soundType === "SEQ" ? { layout: fittedLayout(was.layout, null, streamTrackLimit(plan)) } : {};
    if (player === null || !choicePlays(plan, player, kind)) {
      return { soundId: sound.soundId, include: was.include, player: defaultPlayer(plan, sound, kind), playerPicked: false, kind, ...layout };
    }
    return { soundId: sound.soundId, include: was.include, player, playerPicked: was.playerPicked, kind, ...layout };
  });
  const groups = choices.groups === null ? null
    : inGroupOrder(plan, choices.groups.map(group => sameIn(plan.groups, before.groups, group)).filter(group => group !== null));
  return { sounds, groups, fidelity: choices.fidelity, sampleFormat: keptFormat(plan, choices.sampleFormat) };
}

/** Maps a new-player choice onto the new plan.

    If the target gained a player of that name since chosenWith (an earlier partial paste
    created it), use it. A name that clashed with an existing player stays a new name so the
    sheet still reports the clash. */
function keptNew(plan: PastePlan, before: PastePlan, player: { newName: string }): PlayerChoice {
  const name = player.newName.trim();
  if (!name || before.players.some(each => each.name === name)) return { newName: player.newName };
  return plan.players.find(each => each.name === name)?.index ?? { newName: player.newName };
}

/** format if the plan offers it and it isn't the default, else null. */
export function keptFormat(plan: PastePlan, format: string | null): string | null {
  const formats = plan.sampleFormats.map(each => each.value);
  return format !== null && formats.includes(format) && format !== formats[0] ? format : null;
}

/** Finds the entry named like before[index] in now. Prefers the same index, else the first
    match by name, else null. */
function sameIn(now: readonly { index: number; name: string }[], before: readonly { index: number; name: string }[], index: number): number | null {
  const name = before.find(each => each.index === index)?.name;
  if (name === undefined) return null;
  if (now.some(each => each.index === index && each.name === name)) return index;
  return now.find(each => each.name === name)?.index ?? null;
}

/** Dedupes groups and sorts them in target order. The host doesn't care, but the summary
    reads better. */
export function inGroupOrder(plan: PastePlan, groups: readonly number[]): number[] {
  const chosen = new Set(groups);
  return plan.groups.map(group => group.index).filter(group => chosen.has(group));
}

/** Applies a SoundsAction. Returns choices itself when nothing changed. */
export function chooseFor(plan: PastePlan, choices: SheetChoices, action: SoundsAction): SheetChoices {
  const ids = new Set(action.sounds);
  let changed = false;
  const sounds = choices.sounds.map((choice, index) => {
    const sound = plan.sounds[index];
    if (!sound || sound.blocked || !ids.has(choice.soundId)) return choice;
    const next = chosenOne(plan, sound, choice, action);
    if (next !== choice) changed = true;
    return next;
  });
  return changed ? { ...choices, sounds } : choices;
}

/** Applies a SoundsAction to one sound.

    A type change switches to the type's suggested player unless the user picked one that
    plays the new type. A player that can't play the sound's type (a DS stream player for a
    sequence) is ignored. */
export function chosenOne(plan: PastePlan, sound: PasteSoundPlan, choice: SoundChoice, action: SoundsAction): SoundChoice {
  if (action.type === "include") return action.include === choice.include ? choice : { ...choice, include: action.include };
  if (action.type === "kind") {
    const kind = action.kind ?? ownKind(sound);
    if (kind === choice.kind || !kindsOf(sound).includes(kind)) return choice;
    if (choice.playerPicked && choicePlays(plan, choice.player, kind)) return { ...choice, kind };
    return { ...choice, kind, player: defaultPlayer(plan, sound, kind), playerPicked: false };
  }
  const picked = action.player !== null;
  const player = action.player ?? defaultPlayer(plan, sound, choice.kind);
  if (!choicePlays(plan, player, choice.kind)) return choice;
  if (samePlayer(player, choice.player) && picked === choice.playerPicked) return choice;
  return { ...choice, player: typeof player === "number" ? player : { newName: player.newName }, playerPicked: picked };
}

/** Sounds that aren't blocked. */
export function going(plan: PastePlan): PasteSoundPlan[] {
  return plan.sounds.filter(sound => !sound.blocked);
}

/** Included, unblocked sounds with their choices. */
export function includedChoices(plan: PastePlan, choices: SheetChoices): { sound: PasteSoundPlan; choice: SoundChoice }[] {
  const found: { sound: PasteSoundPlan; choice: SoundChoice }[] = [];
  plan.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    if (!sound.blocked && choice?.include && choice.soundId === sound.soundId) found.push({ sound, choice });
  });
  return found;
}

export function included(plan: PastePlan, choices: SheetChoices): PasteSoundPlan[] {
  return includedChoices(plan, choices).map(each => each.sound);
}

/** Sounds for the stack and heading: the included ones. If the paste is blocked outright,
    the unblocked ones instead (all of them if none are). */
export function stackSounds(plan: PastePlan, choices: SheetChoices): PasteSoundPlan[] {
  if (!cantGoIn(plan)) return included(plan, choices);
  const could = going(plan);
  return could.length ? could : plan.sounds;
}

/** Default groups for a sound's chosen player and type.

    Uses the type's suggestion when the player is the suggested one or new
    (PasteSuggestion.groups). Otherwise uses the player's suggestedGroups. */
function groupsOf(plan: PastePlan, sound: PasteSoundPlan, choice: SoundChoice): readonly number[] {
  const suggestion = suggestionFor(sound, choice.kind);
  if (typeof choice.player !== "number") return suggestion.newPlayerGroups ?? [];
  if (choice.player === suggestion.player && suggestion.groups) return suggestion.groups;
  return plan.players.find(player => player.index === choice.player)?.suggestedGroups ?? [];
}

/** Union of groupsOf() over the included sounds, in target order. */
export function autoGroups(plan: PastePlan, choices: SheetChoices): number[] {
  const found = new Set<number>();
  for (const { sound, choice } of includedChoices(plan, choices)) {
    for (const group of groupsOf(plan, sound, choice)) found.add(group);
  }
  return inGroupOrder(plan, [...found]);
}

/** The user's groups, else autoGroups. */
export function chosenGroups(plan: PastePlan, choices: SheetChoices): number[] {
  return choices.groups ?? autoGroups(plan, choices);
}

/** DS players play either streams or other sounds, never both. A new player takes the type
    of its first sound. */
function streamsApart(plan: PastePlan): boolean {
  return plan.target.platform === "DS";
}

/** Blocking problems by sound id: invalid new-player names, and on the DS a new player shared
    by a stream and a non-stream. */
export function choiceProblems(plan: PastePlan, choices: SheetChoices): Map<number, string> {
  const problems = new Map<number, string>();
  const sharing = new Map<string, { soundId: number; stream: boolean }[]>();
  for (const { sound, choice } of includedChoices(plan, choices)) {
    if (typeof choice.player === "number") continue;
    const problem = newPlayerProblem(plan, choice.player.newName);
    if (problem) problems.set(sound.soundId, problem);
    const name = choice.player.newName.trim();
    const shared = { soundId: sound.soundId, stream: choice.kind === "STRM" };
    const others = sharing.get(name);
    if (others) others.push(shared);
    else sharing.set(name, [shared]);
  }
  if (!streamsApart(plan)) return problems;
  for (const [name, sounds] of sharing) {
    if (!sounds.some(each => each.stream) || sounds.every(each => each.stream)) continue;
    for (const { soundId } of sounds) {
      if (!problems.has(soundId)) problems.set(soundId, `On the DS, ${name} can play streams or the other sounds, not both`);
    }
  }
  return problems;
}

/** Non-blocking warnings for an included sound.

    Includes the plan's own warning, plus the suggestion's load warning when the sound uses
    the suggested player and noGroups is set. */
export function soundWarnings(sound: PasteSoundPlan, choice: SoundChoice, noGroups: boolean): string[] {
  const own = suggestionFor(sound, ownKind(sound)).warning ?? null;
  // The plan falls back to the own type's suggestion warning. Don't show that one twice.
  const warnings = sound.warning !== null && sound.warning !== own ? [sound.warning] : [];
  const suggestion = suggestionFor(sound, choice.kind);
  const suggested = typeof choice.player === "number" ? choice.player === suggestion.player : suggestion.player === null;
  if (noGroups && suggested && suggestion.warning) warnings.push(suggestion.warning);
  return warnings;
}

/** Hint under the sample format when new streams have a fixed encoding (Wii DSP-ADPCM, say)
    regardless of the choice. Null otherwise. */
export function sampleFormatHint(plan: PastePlan, choices: SheetChoices): string | null {
  const only = plan.streamSampleFormats;
  if (only?.length !== 1 || plan.sampleFormats.length <= 1) return null;
  const streams = includedChoices(plan, choices).some(({ sound, choice }) =>
    choice.kind === "STRM" && (plan.mode === "port" || choice.kind !== sound.soundType));
  const format = plan.sampleFormats.find(each => each.value === only[0])?.label ?? only[0];
  return streams ? `${plan.target.platform} streams are always ${format}` : null;
}

export function changesType(plan: PastePlan, choices: SheetChoices): boolean {
  return includedChoices(plan, choices).some(({ sound, choice }) => choice.kind !== sound.soundType);
}

/** The sheet asks for a sample format on a port or a type change. */
export function asksSampleFormat(plan: PastePlan, choices: SheetChoices): boolean {
  return plan.sampleFormats.length > 0 && (plan.mode === "port" || changesType(plan, choices));
}

/** Not blocked, at least one sound included, and no choice or layout problems. */
export function canConfirm(plan: PastePlan, choices: SheetChoices): boolean {
  return !plan.blocked && includedChoices(plan, choices).length > 0 && choiceProblems(plan, choices).size === 0
    && layoutProblems(plan, choices).size === 0;
}

/** The PasteOptions for desktop.pasteSounds.

    streamTracks is sent only for non-default layouts. Fidelity only applies to ports, and
    sampleFormat only when the sheet asked for one. */
export function pasteOptions(plan: PastePlan, choices: SheetChoices): PasteOptions {
  return {
    sounds: includedChoices(plan, choices).map(({ sound, choice }): PasteSoundChoice => {
      const streamTracks = laysOutTracks(sound, choice) ? streamTracksOf(choice.layout ?? null) : undefined;
      return {
        soundId: sound.soundId,
        player: typeof choice.player === "number" ? choice.player : { newName: choice.player.newName.trim() },
        kind: choice.kind,
        ...(streamTracks ? { streamTracks } : {}),
      };
    }),
    groups: chosenGroups(plan, choices),
    fidelity: plan.mode === "port" ? choices.fidelity : "semantic",
    sampleFormat: asksSampleFormat(plan, choices) ? keptFormat(plan, choices.sampleFormat) : null,
  };
}

/** Blocked as a whole or every sound blocked, whatever the user chooses. */
export function cantGoIn(plan: PastePlan): boolean {
  return plan.blocked !== null || going(plan).length === 0;
}

/** Layout problems of included sequence-to-stream sounds, by sound id. */
export function layoutProblems(plan: PastePlan, choices: SheetChoices): Map<number, LayoutProblem> {
  const limit = streamTrackLimit(plan);
  const problems = new Map<number, LayoutProblem>();
  for (const { sound, choice } of includedChoices(plan, choices)) {
    if (!laysOutTracks(sound, choice)) continue;
    const problem = layoutProblem(choice.layout ?? null, limit);
    if (problem) problems.set(sound.soundId, problem);
  }
  return problems;
}

/** Applies a LayoutAction, fitted to the target's track limit. Returns choices itself when
    nothing changed. */
export function layoutFor(plan: PastePlan, choices: SheetChoices, action: LayoutAction): SheetChoices {
  const limit = streamTrackLimit(plan);
  let changed = false;
  const sounds = choices.sounds.map((choice, index) => {
    const sound = plan.sounds[index];
    if (!sound || sound.blocked || sound.soundType !== "SEQ" || choice.soundId !== action.soundId) return choice;
    const layout = action.layout ? fittedLayout(action.layout, null, limit) : null;
    const was = choice.layout ?? null;
    if (was === layout || (was && layout && sameLayout(was, layout))) return choice;
    changed = true;
    const next: SoundChoice = { ...choice };
    if (layout) next.layout = layout;
    else delete next.layout;
    return next;
  });
  return changed ? { ...choices, sounds } : choices;
}
