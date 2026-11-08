import type { PatchOutcome } from "../../shared/sidebar";

/** Whether applied operations change how the sound of this name plays: its settings, file data or the player limits.

    File data can belong to a bank or wave archive the sound plays from, so any of it counts. */
export function changesPlayback(outcomes: readonly PatchOutcome[], soundName: string | null): boolean {
  return outcomes.some(outcome => !outcome.skip && (outcome.action === "data" || outcome.kind === "limits"
    || (outcome.action === "set" && outcome.kind === "sounds" && outcome.name !== null && outcome.name === soundName)));
}
