import type { SoundEventStep, SoundEventTrigger } from "../../shared/altoStructure";
import { archiveCache } from "../shell/archiveCaches";

// Pure helpers for the Alto structure views (EventsView.tsx, SoundEventPane.tsx, AltoPacksView.tsx,
// AltoMixView.tsx) and the event focus another view hands to the Events view.

/** Container names as the tree shows them */
export const STEP_KINDS: Record<string, string> = {
  recording: "Recording", silence: "Silence", switch: "Switch", random: "Random", random2: "Random, no repeat",
  blend: "Blend", sequence: "Sequence", grid: "Grid", jump: "Jump",
};

export function stepKind(kind: string): string {
  return STEP_KINDS[kind] ?? kind;
}

/** What starts an event, like "Action Jump" or "Property Speed" */
export function triggerText(trigger: SoundEventTrigger): string {
  if (trigger.kind === "always") return "Always";
  const source = trigger.source ?? "unnamed";
  return trigger.kind === "action" ? `Action ${source}` : `Property ${source}${trigger.global ? " (global)" : ""}`;
}

/** The share of a random container's children each weight gets, in percent. Null for children
    without a weight. */
export function weightShares(steps: readonly SoundEventStep[]): (number | null)[] {
  const total = steps.reduce((sum, step) => sum + (step.weight ?? 0), 0);
  return steps.map(step => step.weight === null || total <= 0 ? null : Math.round(step.weight / total * 1000) / 10);
}

/** Linear gain as decibels, like "-6.0 dB". 0 is silent. */
export function decibels(gain: number): string {
  if (gain <= 0) return "Silent";
  const value = 20 * Math.log10(gain);
  return `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`;
}

/** Counts the recordings a tree's steps reach */
export function recordingSteps(step: SoundEventStep): number {
  return (step.kind === "recording" ? 1 : 0) + step.children.reduce((sum, child) => sum + recordingSteps(child), 0);
}

/** An event another view asked the Events view to show, with a search that lists it */
export interface EventFocus { id: string | null; query: string }
const focused = archiveCache<EventFocus>();

export function focusEvent(archiveId: string, focus: EventFocus): void {
  focused.set(archiveId, focus);
}

/** The pending focus, once. The Events view takes it when it shows. */
export function takeFocus(archiveId: string): EventFocus | undefined {
  const focus = focused.get(archiveId);
  focused.delete(archiveId);
  return focus;
}
