// The loop that the replace sheet sets for new audio. The fields hold text
// while the user types, so the model reads them and says what loop they set.

import { count } from "../../core/wording/words";
import { formatPlaybackTime } from "../player/playerTime";
import type { LoopChoice, LoopEdit, ReplaceCheck, ReplacePlan } from "./replaceTypes";
import { cutAfterLoop, loopRangeError, loopsBetween, PLAYS_ONCE, replacementDoesNotLoop } from "./replaceWords";

/** The loop fields as the user left them. start and end are in samples. */
export interface LoopDraft {
  looping: boolean;
  start: string;
  end: string;
}

/** The fields that the sheet starts with for a plan's loop. */
export const loopDraft = (edit: LoopEdit): LoopDraft => ({
  looping: edit.looping,
  start: String(edit.start),
  end: String(edit.end),
});

const whole = (text: string): number | null => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null);

/**
 * The loop that draft sets, or the sentence that says why its numbers don't
 * work. A loop needs a start before its end, both within the audio.
 */
export function loopChoice(edit: LoopEdit, draft: LoopDraft): LoopChoice | { error: string } {
  if (!draft.looping) {
    return false;
  }

  const start = whole(draft.start);
  const end = whole(draft.end);
  if (start === null || end === null || end > edit.samples || start >= end) {
    return { error: loopRangeError(count(edit.samples)) };
  }

  return { start, end };
}

/** Whether a result of loopChoice() is the sentence of a draft that fails. */
export const loopFails = (chosen: LoopChoice | { error: string } | undefined): chosen is { error: string } =>
  typeof chosen === "object" && "error" in chosen;

/** The sample that plays at seconds, kept within the audio. */
export function sampleAt(edit: LoopEdit, seconds: number): number {
  return Math.max(0, Math.min(edit.samples, Math.round(seconds * edit.sampleRate)));
}

/** A sample's time for a field's readout, like "2:24.40". "" for other text. */
export function sampleTime(edit: LoopEdit, text: string): string {
  const sample = whole(text);

  return sample === null ? "" : formatPlaybackTime(sample / edit.sampleRate);
}

/**
 * The plan as the sheet shows and plays it with the loop set in the sheet:
 * the replacement's facts get that loop and the length that is stored with
 * it, and the new audio plays by token. A plan without loop fields, or with
 * no loop set yet, comes back as it is.
 */
export function withLoop(plan: ReplacePlan, chosen: LoopChoice | undefined, token: string | null): ReplacePlan {
  const edit = plan.loopEdit;
  if (!edit || chosen === undefined || !plan.replacement) {
    return plan;
  }

  const loop = chosen
    ? { start: chosen.start / edit.sampleRate, end: chosen.end / edit.sampleRate, startSample: chosen.start }
    : null;

  // What is stored ends at the loop end.
  const seconds = loop ? loop.end : edit.samples / edit.sampleRate;

  return { ...plan, audition: token ?? plan.audition, replacement: { ...plan.replacement, seconds, loop } };
}

/**
 * The check line for the loop set in the sheet, like "Loops from 0:03.23 to
 * 2:24.40.". A loop that ends before the audio does adds how much isn't
 * stored. Audio that plays once warns when the original loops. null for a
 * plan without loop fields.
 */
export function loopCheck(plan: ReplacePlan, chosen: LoopChoice | undefined): ReplaceCheck | null {
  const edit = plan.loopEdit;
  if (!edit || chosen === undefined) {
    return null;
  }

  if (!chosen) {
    return plan.current?.loop
      ? { tone: "warn", text: replacementDoesNotLoop(plan.fileName) }
      : { tone: "ok", text: PLAYS_ONCE };
  }

  const time = (sample: number) => formatPlaybackTime(sample / edit.sampleRate);
  const loops = loopsBetween(time(chosen.start), time(chosen.end));
  const cut = edit.samples - chosen.end;

  return { tone: "ok", text: cut > 0 ? `${loops} ${cutAfterLoop(time(cut))}` : loops };
}
