import type { SoundEventStep, SoundEventTrigger } from "../../../shared/altoStructure";
import { archiveCache } from "../../core/workspace/archiveCaches";
import type { EventFocus } from "../../core/workspace/viewActions";

export type { EventFocus } from "../../core/workspace/viewActions";

export const STEP_KINDS: Record<string, string> = {
  recording: "Recording",
  silence: "Silence",
  switch: "Switch",
  random: "Random",
  random2: "Random, no repeat",
  blend: "Blend",
  sequence: "Sequence",
  grid: "Grid",
  jump: "Jump",
};

export function stepKind(kind: string): string {
  return STEP_KINDS[kind] ?? kind;
}

/** Format a trigger, like "Action Jump" or "Property Speed (global)". */
export function triggerText(trigger: SoundEventTrigger): string {
  if (trigger.kind === "always") {
    return "Always";
  }

  const source = trigger.source ?? "unnamed";
  return trigger.kind === "action" ? `Action ${source}` : `Property ${source}${trigger.global ? " (global)" : ""}`;
}

/**
 * Compute each child's percentage share of a random container's weight, like
 * [25, 75, null]. Entries without a weight or with zero total return null.
 */
export function weightShares(steps: readonly SoundEventStep[]): (number | null)[] {
  const total = steps.reduce((sum, step) => sum + (step.weight ?? 0), 0);

  return steps.map(step => (step.weight === null || total <= 0 ? null : Math.round((step.weight / total) * 1000) / 10));
}

/** Format linear gain in dB (e.g. "-6.0 dB"), or "Silent" for zero gain. */
export function decibels(gain: number): string {
  if (gain <= 0) {
    return "Silent";
  }

  const value = 20 * Math.log10(gain);

  return `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;
}

/** Count all recording steps inside step's subtree, including step itself. */
export function recordingSteps(step: SoundEventStep): number {
  const self = step.kind === "recording" ? 1 : 0;

  return self + step.children.reduce((sum, child) => sum + recordingSteps(child), 0);
}

const focused = archiveCache<EventFocus>();

export function focusEvent(archiveId: string, focus: EventFocus): void {
  focused.set(archiveId, focus);
}

/** Pop and return any pending focus target for an archive's Events view. */
export function takeFocus(archiveId: string): EventFocus | undefined {
  const focus = focused.get(archiveId);
  focused.delete(archiveId);

  return focus;
}
