import type { PasteFidelity, PastePlan, PastedSound } from "../../shared/pasting";
import { asksSampleFormat, cantGoIn, choiceProblems, chosenGroups, includedChoices, layoutProblems, stackSounds, type SheetChoices } from "./pasteChoices";
import { KIND_NAMES } from "./pasteKinds";
import type { Progress, SheetState } from "./pasteSheetModel";
import type { PasteVariant } from "./pasteRequests";
import type { LayoutProblem } from "./streamLayout";

// UI text for the paste sheet, plus a few display helpers.

/** "duplicate" is a copy within the same archive. */
export type PasteKind = "port" | "copy" | "duplicate";

export function pasteKind(plan: PastePlan): PasteKind {
  if (plan.mode === "port") return "port";
  return plan.source.id === plan.target.id ? "duplicate" : "copy";
}

export const VERBS: Record<PasteKind, { now: string; doing: string; did: string }> = {
  port: { now: "Port", doing: "Porting", did: "Ported" },
  copy: { now: "Copy", doing: "Copying", did: "Copied" },
  duplicate: { now: "Duplicate", doing: "Duplicating", did: "Duplicated" },
};

/** Like Port, Porting, Ported. */
export function pasteVerbs(plan: PastePlan): { now: string; doing: string; did: string } {
  return VERBS[pasteKind(plan)];
}

/** The single sound's name, or a count. */
export function soundsPhrase(sounds: readonly { name: string }[]): string {
  const [first] = sounds;
  if (sounds.length === 1 && first) return first.name;
  if (sounds.length === 0) return "no sounds";
  return `${sounds.length.toLocaleString("en-US")} sounds`;
}

function into(plan: PastePlan, kind: PasteKind): string {
  if (kind === "port") return ` to ${plan.target.platform}`;
  if (kind === "copy") return ` into ${plan.target.title}`;
  return "";
}

/** The sheet's heading, like "Port 3 sounds to Wii" or "Copied BGM_TITLE into Sound". */
export function sheetTitle(state: SheetState, transfer: readonly { name: string }[]): string {
  if (state.phase === "planning") return `Paste ${soundsPhrase(transfer)}`;
  if (!state.plan || !state.choices) return `Can't paste ${soundsPhrase(transfer)} here`;
  const { plan } = state;
  const kind = pasteKind(plan);
  const verbs = VERBS[kind];
  const shown = stackSounds(plan, state.choices);
  if (state.phase === "ready") return `${verbs.now} ${soundsPhrase(shown)}${into(plan, kind)}`;
  if (state.phase === "running") return `${verbs.doing} ${soundsPhrase(shown)}${into(plan, kind)}…`;
  if (state.phase === "error") return `Couldn't ${verbs.now.toLowerCase()} ${soundsPhrase(shown)}`;
  const pasted = state.sounds.filter(sound => sound.newSoundId !== null);
  if (!pasted.length) return `Couldn't ${verbs.now.toLowerCase()} ${soundsPhrase(state.sounds.length ? state.sounds : shown)}`;
  const what = pasted.length === state.sounds.length ? soundsPhrase(pasted)
    : `${pasted.length.toLocaleString("en-US")} of ${state.sounds.length.toLocaleString("en-US")} sounds`;
  // Name the archive even for a port, since that's where the sounds are now.
  return `${verbs.did} ${what}${kind === "duplicate" ? "" : ` into ${plan.target.title}`}`;
}

/** Primary button label: Port for ports, Paste from the Edit menu, else Copy or Duplicate. */
export function confirmLabel(plan: PastePlan, variant: PasteVariant): string {
  const kind = pasteKind(plan);
  if (kind === "port") return "Port";
  return variant === "paste" ? "Paste" : VERBS[kind].now;
}

export function dragCaption(plan: PastePlan): string {
  return `Drag to ${VERBS[pasteKind(plan)].now.toLowerCase()}`;
}

/** Caption under the arrow while ready. */
export function flowCaption(plan: PastePlan, choices: SheetChoices): string {
  if (cantGoIn(plan)) return "Can't paste";
  if (!includedChoices(plan, choices).length) return "No sounds chosen";
  if (choiceProblems(plan, choices).size) return "Invalid player name";
  if (layoutProblems(plan, choices).size) return "Invalid track layout";
  return dragCaption(plan);
}

/** Why the paste can't go ahead with the current choices, or null. */
export function readyNote(plan: PastePlan, choices: SheetChoices): string | null {
  if (cantGoIn(plan)) return null;
  if (!includedChoices(plan, choices).length) return `Choose the sounds to ${VERBS[pasteKind(plan)].now.toLowerCase()}`;
  const problems = choiceProblems(plan, choices).size;
  if (problems) return problems === 1 ? "Enter a valid player name." : `Enter valid player names for ${problems.toLocaleString("en-US")} sounds.`;
  return layoutNote(plan, layoutProblems(plan, choices));
}

export const FIDELITIES: readonly { value: PasteFidelity; label: string; hint(platform: string): string }[] = [
  { value: "semantic", label: "Same commands",
    hint: platform => `Plays the same notes and commands, the way the ${platform}'s hardware plays them.` },
  { value: "output", label: "Same sound",
    hint: platform => `Sounds as close to the original as the ${platform} can, rendering what it can't play.` },
];

export function hasOptions(plan: PastePlan, choices: SheetChoices): boolean {
  return plan.groups.length > 0 || plan.mode === "port" || asksSampleFormat(plan, choices);
}

/** One-line summary shown next to the collapsed Options. */
export function optionsSummary(plan: PastePlan, choices: SheetChoices): string {
  const parts: string[] = [];
  if (plan.groups.length) {
    const groups = chosenGroups(plan, choices);
    const [group] = groups;
    parts.push(groups.length === 0 ? "No groups"
      : groups.length === 1 && group !== undefined ? plan.groups.find(each => each.index === group)?.name ?? "1 group"
        : `${groups.length} groups`);
  }
  if (plan.mode === "port") parts.push(FIDELITIES.find(fidelity => fidelity.value === choices.fidelity)?.label ?? "");
  if (asksSampleFormat(plan, choices)) {
    const format = choices.sampleFormat === null ? null : plan.sampleFormats.find(each => each.value === choices.sampleFormat);
    if (format) parts.push(format.label);
  }
  return parts.filter(Boolean).join(" · ");
}

function layoutNote(plan: PastePlan, problems: ReadonlyMap<number, LayoutProblem>): string | null {
  if (!problems.size) return null;
  if (problems.size > 1) return `Fix the track layouts for ${problems.size.toLocaleString("en-US")} streams.`;
  const [[soundId, problem]] = [...problems] as [[number, LayoutProblem]];
  const name = plan.sounds.find(sound => sound.soundId === soundId)?.name ?? "A sound";
  return problem.kind === "nothing" ? `No tracks selected for ${name}. Select a track.` : `Too many stream tracks for ${name}. Remove tracks to fit ${plan.target.platform}.`;
}

/** Card name font size in px. Longer names get smaller text so they fit in a few lines. */
export function cardNameSize(name: string): number {
  const length = name.length;
  return length <= 22 ? 10.5 : length <= 34 ? 9.5 : length <= 48 ? 8.5 : 8;
}

/** Well progress. The label counts the sound in progress, so "2 / 3" while the second runs. */
export function progressShown(progress: Progress): { fraction: number; label: string; current: string | null } {
  const total = Math.max(0, progress.total);
  const done = Math.max(0, Math.min(progress.done, total));
  const at = progress.current !== null ? Math.min(done + 1, total) : done;
  return { fraction: total ? done / total : 0, label: `${at} / ${total}`, current: progress.current };
}

export function resultCounts(sounds: readonly PastedSound[]): { pasted: number; failed: number; notes: number } {
  let pasted = 0, failed = 0, notes = 0;
  for (const sound of sounds) {
    if (sound.newSoundId !== null) pasted++;
    else failed++;
    notes += sound.notes.length;
  }
  return { pasted, failed, notes };
}

/** Display name of the new type if it differs from own, else null. */
export function becameKind(sound: PastedSound, own: string | undefined): string | null {
  if (!sound.newKind || sound.newSoundId === null || sound.newKind === own) return null;
  return KIND_NAMES[sound.newKind] ?? sound.newKind;
}

export function copiedMessage(sounds: readonly { name: string }[]): string {
  return `Copied ${soundsPhrase(sounds)}`;
}

/** The majority sound type, used as data-accent by the sheet, drag ghost and copy toast.
    Ties go to the type that appears first. Null for no sounds. */
export function accentKind(sounds: readonly { soundType: string }[]): string | null {
  const counts = new Map<string, number>();
  for (const { soundType } of sounds) counts.set(soundType, (counts.get(soundType) ?? 0) + 1);
  let best: string | null = null;
  let most = 0;
  for (const [kind, count] of counts) {
    if (count > most) { best = kind; most = count; }
  }
  return best;
}
