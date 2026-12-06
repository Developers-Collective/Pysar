import { OTHER_SOUND_UNCHANGED, OTHER_SOUNDS_UNCHANGED } from "./transferWords";

// Retry options for sounds that failed to paste.

import type { PastedSound, PastePlan, PasteSoundPlan } from "../../../shared/pasting";
import { count } from "../../core/wording/words";
import { chosenOne, type SheetChoices, type SoundChoice } from "./pasteChoices";
import { KIND_NAMES, kindNoun, kindsOf } from "./pasteKinds";
import type { Earlier, SheetState } from "./pasteSheetModel";
import { pasteKind, VERBS } from "./pasteWords";
import {
  PASTE_FAILED,
  previousAttempt,
  RETRY_MANY_DESCRIPTION,
  RETRY_ON_SHEET,
  RETRY_ONE_DESCRIPTION,
  retryAsType,
} from "./transferWords";

/**
 * An included, unblocked sound that failed. error is the host's message, or the
 * refusal if the whole paste was refused.
 */
export interface FailedSound {
  /** Index into plan.sounds and choices.sounds. */
  index: number;
  sound: PasteSoundPlan;
  choice: SoundChoice;
  error: string;
}

/**
 * The sounds that can be retried.
 *
 * After a paste, those are the sounds that the host reports as failed. The
 * host's results cover the included and the blocked sounds in plan order. A
 * sound that appears twice in the plan has two results.
 *
 * After a refusal of the whole paste, every included sound can be retried.
 * The list is empty before the paste. It's also empty when the refusal came
 * because an archive changed. Try Again handles that case.
 */
export function failedSounds(state: SheetState): FailedSound[] {
  if (state.phase === "error") {
    if (!state.plan || !state.choices || state.retry) {
      return [];
    }

    const { message } = state;
    return chosenAt(state.plan, state.choices).map(each => ({ ...each, error: message }));
  }
  if (state.phase !== "done") {
    return [];
  }

  const { plan, choices } = state;
  const results = new Map<number, PastedSound[]>();
  for (const result of state.sounds) {
    const same = results.get(result.soundId);
    if (same) {
      same.push(result);
    } else {
      results.set(result.soundId, [result]);
    }
  }
  const failed: FailedSound[] = [];
  plan.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    const chosen = choice !== undefined && choice.include && choice.soundId === sound.soundId;
    if (!sound.blocked && !chosen) {
      return;
    }

    const result = results.get(sound.soundId)?.shift();
    if (!result || sound.blocked || !choice || result.newSoundId !== null) {
      return;
    }

    failed.push({ index, sound, choice, error: result.error ?? PASTE_FAILED });
  });
  return failed;
}

interface RetrySound {
  index: number;
  sound: PasteSoundPlan;
  choice: SoundChoice;
}

function chosenAt(
  plan: PastePlan,
  choices: SheetChoices,
): {
  index: number;
  sound: PasteSoundPlan;
  choice: SoundChoice;
}[] {
  const found: RetrySound[] = [];
  plan.sounds.forEach((sound, index) => {
    const choice = choices.sounds[index];
    if (!sound.blocked && choice?.include && choice.soundId === sound.soundId) {
      found.push({ index, sound, choice });
    }
  });
  return found;
}

/**
 * Retry types, most likely to succeed first. A stream is rendered audio and
 * skips the target's bank and wave limits (DS wave loops must start within
 * 65,535 words, say). A wave sound is rendered too but loads whole. A sequence
 * must fit the target's banks and waves.
 */
const RETRY_ORDER = ["STRM", "WAVE", "SEQ"];

const retryRank = (kind: string) => {
  const at = RETRY_ORDER.indexOf(kind);
  return at < 0 ? RETRY_ORDER.length : at;
};

/** A sound type available for retrying a failed transfer. */
export interface RetryKind {
  kind: string;

  /**
   * How many failed sounds can become kind and weren't already tried as kind.
   * The other failed sounds keep their type.
   */
  count: number;
}

/** Types any failed sound could be retried as, in RETRY_ORDER. */
export function retryKinds(failed: readonly FailedSound[]): RetryKind[] {
  const counts = new Map<string, number>();
  for (const { sound, choice } of failed) {
    for (const kind of kindsOf(sound)) {
      if (kind !== choice.kind) {
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
      }
    }
  }
  return [...counts].map(([kind, count]) => ({ kind, count })).sort((a, b) => retryRank(a.kind) - retryRank(b.kind));
}

/**
 * Choices for a retry: only the failed sounds included, switched to kind where
 * possible.
 *
 * The kind switch follows the same player rules as picking a type in the row.
 * Groups, fidelity and sample format stay unchanged.
 */
export function retryChoices(
  plan: PastePlan,
  choices: SheetChoices,
  failed: readonly FailedSound[],
  kind: string | null,
): SheetChoices {
  const again = new Set(failed.map(each => each.index));
  const sounds = choices.sounds.map((choice, index) => {
    const sound = plan.sounds[index];
    if (!sound || sound.blocked || !again.has(index)) {
      return choice.include ? { ...choice, include: false } : choice;
    }

    const going = choice.include ? choice : { ...choice, include: true };
    return kind === null ? going : chosenOne(plan, sound, going, { type: "kind", sounds: [sound.soundId], kind });
  });
  return { ...choices, sounds };
}

/** The label of a retry-as-type button, like "Port as stream". */
export function retryLabel(plan: PastePlan, kind: string): string {
  return `${VERBS[pasteKind(plan)].now} as ${BUTTON_KINDS[kind] ?? kind}`;
}

export function retryHeading(failed: readonly { sound: { name: string } }[]): string {
  const [first] = failed;
  if (failed.length === 1 && first) {
    return "Retry options";
  }

  return "Retry options";
}

/** Tooltip for a retry-as-type button. */
export function retryHint(failed: readonly FailedSound[], retry: RetryKind): string {
  const [first] = failed;
  const rest = failed.length - retry.count;
  const as =
    failed.length === 1 && first
      ? `${first.sound.name} as ${kindNoun(retry.kind)}`
      : rest <= 0
        ? `All ${count(failed.length)} as ${kindPlural(retry.kind)}`
        : retryAsType(
            count(retry.count),
            retry.count === 1 ? kindNoun(retry.kind) : kindPlural(retry.kind),
            rest === 1 ? OTHER_SOUND_UNCHANGED : OTHER_SOUNDS_UNCHANGED,
          );
  return RETRY_ON_SHEET(as);
}

/** Tooltip for Change options. */
export function changeOptionsHint(count: number): string {
  return count === 1 ? RETRY_ONE_DESCRIPTION : RETRY_MANY_DESCRIPTION;
}

/**
 * The note on a retried sound that gives the last attempt's error. Null once
 * the sound is set to a type other than the one that failed.
 */
export function earlierNote(earlier: Earlier | undefined, sound: PasteSoundPlan, choice: SoundChoice): string | null {
  const found = earlier?.sounds.find(each => each.soundId === sound.soundId && each.name === sound.name);
  if (!found || found.kind !== choice.kind) {
    return null;
  }

  return previousAttempt(kindNoun(found.kind), found.error);
}

export function refusalTitle(plan: PastePlan): string {
  return `Couldn't ${VERBS[pasteKind(plan)].now.toLowerCase()} last time`;
}

const BUTTON_KINDS: Record<string, string> = { SEQ: "sequence", WAVE: "wave sound", STRM: "stream" };

function kindPlural(kind: string): string {
  return `${(KIND_NAMES[kind] ?? kind).toLowerCase()}s`;
}
