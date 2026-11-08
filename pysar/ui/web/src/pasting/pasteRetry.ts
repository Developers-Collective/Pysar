import type { PastePlan, PasteSoundPlan, PastedSound } from "../../shared/pasting";
import { chosenOne, type SheetChoices, type SoundChoice } from "./pasteChoices";
import { KIND_NAMES, kindNoun, kindsOf } from "./pasteKinds";
import type { Earlier, SheetState } from "./pasteSheetModel";
import { pasteKind, VERBS } from "./pasteWording";

// Retry options for sounds that failed to paste.

/** An included, unblocked sound that failed. error is the host's message, or the refusal if
    the whole paste was refused. */
export interface FailedSound {
  /** Index into plan.sounds and choices.sounds. */
  index: number;
  sound: PasteSoundPlan;
  choice: SoundChoice;
  error: string;
}

/** Sounds that can be retried.

    When done, the ones the host reports as failed. Host results cover the included and the
    blocked sounds in plan order, with duplicates repeated. After a refusal of the whole
    paste, every included sound. Empty before the paste. Also empty after a "target
    changed" error because Try Again handles that. */
export function failedSounds(state: SheetState): FailedSound[] {
  if (state.phase === "error") {
    if (!state.plan || !state.choices || state.retry) return [];
    const { message } = state;
    return chosenAt(state.plan, state.choices).map(each => ({ ...each, error: message }));
  }
  if (state.phase !== "done") return [];
  const { plan, choices } = state;
  const results = new Map<number, PastedSound[]>();
  for (const result of state.sounds) {
    const same = results.get(result.soundId);
    if (same) same.push(result);
    else results.set(result.soundId, [result]);
  }
  const failed: FailedSound[] = [];
  plan.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    const chosen = choice !== undefined && choice.include && choice.soundId === sound.soundId;
    if (!sound.blocked && !chosen) return;
    const result = results.get(sound.soundId)?.shift();
    if (!result || sound.blocked || !choice || result.newSoundId !== null) return;
    failed.push({ index, sound, choice, error: result.error ?? "Couldn't paste the sound. Retry or change options." });
  });
  return failed;
}

function chosenAt(plan: PastePlan, choices: SheetChoices): { index: number; sound: PasteSoundPlan; choice: SoundChoice }[] {
  const found: { index: number; sound: PasteSoundPlan; choice: SoundChoice }[] = [];
  plan.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    if (!sound.blocked && choice?.include && choice.soundId === sound.soundId) found.push({ index, sound, choice });
  });
  return found;
}

/** Retry types, most likely to succeed first. A stream is rendered audio and skips the
    target's bank and wave limits (DS wave loops must start within 65,535 words, say). A wave
    sound is rendered too but loads whole. A sequence must fit the target's banks and waves. */
const RETRY_ORDER = ["STRM", "WAVE", "SEQ"];

const retryRank = (kind: string) => {
  const at = RETRY_ORDER.indexOf(kind);
  return at < 0 ? RETRY_ORDER.length : at;
};

export interface RetryKind {
  kind: string;
  /** Failed sounds that can become kind and weren't tried as it. The rest keep their type. */
  count: number;
}

/** Types any failed sound could be retried as, in RETRY_ORDER. */
export function retryKinds(failed: readonly FailedSound[]): RetryKind[] {
  const counts = new Map<string, number>();
  for (const { sound, choice } of failed) {
    for (const kind of kindsOf(sound)) if (kind !== choice.kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => retryRank(a.kind) - retryRank(b.kind));
}

/** Choices for a retry: only the failed sounds included, switched to kind where possible.

    The kind switch follows the same player rules as picking a type in the row. Groups,
    fidelity and sample format stay unchanged. */
export function retryChoices(plan: PastePlan, choices: SheetChoices, failed: readonly FailedSound[], kind: string | null): SheetChoices {
  const again = new Set(failed.map(each => each.index));
  const sounds = choices.sounds.map((choice, index) => {
    const sound = plan.sounds[index];
    if (!sound || sound.blocked || !again.has(index)) return choice.include ? { ...choice, include: false } : choice;
    const going = choice.include ? choice : { ...choice, include: true };
    return kind === null ? going : chosenOne(plan, sound, going, { type: "kind", sounds: [sound.soundId], kind });
  });
  return { ...choices, sounds };
}

/** Like "Port as Stream". */
export function retryLabel(plan: PastePlan, kind: string): string {
  return `${VERBS[pasteKind(plan)].now} as ${BUTTON_KINDS[kind] ?? kind}`;
}

export function retryHeading(failed: readonly { sound: { name: string } }[]): string {
  const [first] = failed;
  if (failed.length === 1 && first) return "Retry options";
  return "Retry options";
}

/** Tooltip for a retry-as-type button. */
export function retryHint(failed: readonly FailedSound[], retry: RetryKind): string {
  const [first] = failed;
  const rest = failed.length - retry.count;
  const as = failed.length === 1 && first ? `${first.sound.name} as ${kindNoun(retry.kind)}`
    : rest <= 0 ? `All ${failed.length.toLocaleString("en-US")} as ${kindPlural(retry.kind)}`
      : `${retry.count === 1 ? `1 of them as ${kindNoun(retry.kind)}` : `${retry.count.toLocaleString("en-US")} of them as ${kindPlural(retry.kind)}`}, ${
        rest === 1 ? "the other as it was" : "the others as they were"}`;
  return `${as}, back on the sheet to go in again`;
}

/** Tooltip for Change Options…. */
export function changeOptionsHint(count: number): string {
  return count === 1 ? "Back on the sheet as it was chosen, to change its type, player, groups and the rest"
    : "Just those that didn't go in, back on the sheet as they were chosen, to change their types, players, groups and the rest";
}

/** Last attempt's error for a retried sound, while it's still set to the type that failed. */
export function earlierNote(earlier: Earlier | undefined, sound: PasteSoundPlan, choice: SoundChoice): string | null {
  const found = earlier?.sounds.find(each => each.soundId === sound.soundId && each.name === sound.name);
  if (!found || found.kind !== choice.kind) return null;
  return `Previous attempt as ${kindNoun(found.kind)} failed: ${found.error}`;
}

export function refusalTitle(plan: PastePlan): string {
  return `Couldn't ${VERBS[pasteKind(plan)].now.toLowerCase()} last time`;
}

const BUTTON_KINDS: Record<string, string> = { SEQ: "sequence", WAVE: "wave sound", STRM: "stream" };

function kindPlural(kind: string): string {
  return `${(KIND_NAMES[kind] ?? kind).toLowerCase()}s`;
}
