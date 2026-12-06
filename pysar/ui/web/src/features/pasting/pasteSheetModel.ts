// The paste sheet's state machine.
//
// The phases are planning, ready and running. They end in done or error. A
// retry from done or error returns to ready with only the failed sounds. The
// choice logic lives in pasteChoices.ts and the retry logic in pasteRetry.ts.

import type { PastedSound, PastePlan, PasteProgress, PasteResult } from "../../../shared/pasting";
import { inGroupOrder, keptFormat } from "./pasteChoiceModel";
import { keptChoices } from "./pasteChoiceRestore";
import { canConfirm, chooseFor, chosenGroups, included, layoutFor, type SheetChoices } from "./pasteChoices";
import { jobEndState, type PasteJobOutcome } from "./pasteJobModel";
import type { PlayerChoice } from "./pastePlayers";
import { failedSounds, retryChoices } from "./pasteRetry";
import type { StreamLayout } from "./streamLayout";

/** Latest progress of the paste's job. */
export interface Progress {
  done: number;
  total: number;

  /** Source name of the sound being pasted. */
  current: string | null;
}

interface PastedSoundResult {
  soundId: number;
  name: string;
  kind: string;
  error: string;
}

/**
 * What failed last time, shown during a retry while the choices still match.
 */
export interface Earlier {
  /** Failed sounds with the type they were tried as and the error. */
  sounds: PastedSoundResult[];

  /** Why the whole paste was refused, else null. */
  refusal: string | null;
}

/** The paste lifecycle and the data available in each phase. */
export type SheetState =
  /**
   * After Retry on an error, choices holds the previous choices and
   * chosenWith holds the plan they were made for.
   */
  | {
      phase: "planning";
      plan: null;
      choices: SheetChoices | null;
      chosenWith: PastePlan | null;
    }

  /** earlier is set during a retry. */
  | {
      phase: "ready";
      plan: PastePlan;
      choices: SheetChoices;
      earlier?: Earlier;
    }

  /** token matches PasteProgress.token. */
  | {
      phase: "running";
      plan: PastePlan;
      choices: SheetChoices;
      token: string;
      progress: Progress;
    }
  | {
      phase: "done";
      plan: PastePlan;
      choices: SheetChoices;
      sounds: PastedSound[];
      description: string;
    }

  /**
   * retry is true when the host refused because the target or source
   * changed. Planning again may work then. changedArchive is the id of the
   * archive that changed, when the host said which one.
   */
  | {
      phase: "error";
      plan: PastePlan | null;
      choices: SheetChoices | null;
      message: string;
      details?: string;
      retry: boolean;
      changedArchive?: string;
    };

/** A choice applied to several sounds by id. Blocked sounds are skipped. */
export type SoundsAction =
  | {
      type: "include";
      sounds: readonly number[];
      include: boolean;
    }

  /** null resets each to its own type. */
  | {
      type: "kind";
      sounds: readonly number[];
      kind: string | null;
    }

  /** null resets each to its suggested player. */
  | {
      type: "player";
      sounds: readonly number[];
      player: PlayerChoice | null;
    };

/**
 * An action that sets the stream layout of every row of soundId. A sound can
 * appear in more than one row. A null layout resets it to "All in one".
 */
export interface LayoutAction {
  type: "layout";
  soundId: number;
  layout: StreamLayout | null;
}

/** A paste event that advances the sheet lifecycle. */
export type SheetAction =
  | { type: "planned"; answer: PastePlan | { error: string } }
  | SoundsAction
  | LayoutAction
  | { type: "toggleGroup"; group: number }

  /** [] for no groups, null to follow the players again. */
  | { type: "groups"; groups: number[] | null }
  | { type: "options"; change: Partial<Pick<SheetChoices, "fidelity" | "sampleFormat">> }
  | { type: "start"; token: string }
  | { type: "progress"; progress: PasteProgress }

  /** changed: see changedSince. Only meaningful for an error result. */
  | {
      type: "pasted";
      result: PasteResult;
      changed: boolean;
    }

  /** The paste's job ended. message is the job's summary. */
  | {
      type: "jobEnded";
      outcome: PasteJobOutcome;
      message: string;
    }

  /** A host call rejected. */
  | {
      type: "failed";
      message: string;
      details?: string;
    }
  | { type: "replan" }

  /**
   * Back to ready with only the failed sounds. A kind switches them to that
   * type where possible, as "Port as stream" does. A null kind keeps their old
   * choices, as Change options does.
   */
  | { type: "retry"; kind: string | null };

export const initialSheet: SheetState = { phase: "planning", plan: null, choices: null, chosenWith: null };

export function reduceSheet(state: SheetState, action: SheetAction): SheetState {
  switch (action.type) {
    case "planned": {
      // Accepted while ready too, for quiet replans.
      if (state.phase !== "planning" && state.phase !== "ready") {
        return state;
      }

      const { answer } = action;
      if ("error" in answer) {
        return {
          phase: "error",
          plan: null,
          choices: state.choices,
          message: answer.error,
          retry: false,
        };
      }
      if (state.phase === "planning") {
        return {
          phase: "ready",
          plan: answer,
          choices: keptChoices(state.choices, answer, state.chosenWith),
        };
      }

      // Keep earlier across a quiet replan.
      const ready: SheetState = {
        phase: "ready",
        plan: answer,
        choices: keptChoices(state.choices, answer, state.plan),
      };
      return state.earlier ? { ...ready, earlier: state.earlier } : ready;
    }
    case "include":
    case "kind":
    case "player": {
      if (state.phase !== "ready") {
        return state;
      }

      const choices = chooseFor(state.plan, state.choices, action);
      return choices === state.choices ? state : { ...state, choices };
    }
    case "layout": {
      if (state.phase !== "ready") {
        return state;
      }

      const choices = layoutFor(state.plan, state.choices, action);
      return choices === state.choices ? state : { ...state, choices };
    }
    case "toggleGroup": {
      if (state.phase !== "ready" || !state.plan.groups.some(group => group.index === action.group)) {
        return state;
      }

      const groups = chosenGroups(state.plan, state.choices);
      const next = groups.includes(action.group)
        ? groups.filter(group => group !== action.group)
        : [...groups, action.group];
      return { ...state, choices: { ...state.choices, groups: inGroupOrder(state.plan, next) } };
    }
    case "groups": {
      if (state.phase !== "ready") {
        return state;
      }

      const groups = action.groups === null ? null : inGroupOrder(state.plan, action.groups);
      return { ...state, choices: { ...state.choices, groups } };
    }
    case "options": {
      if (state.phase !== "ready") {
        return state;
      }

      const { fidelity = state.choices.fidelity, sampleFormat = state.choices.sampleFormat } = action.change;
      return {
        ...state,
        choices: { ...state.choices, fidelity, sampleFormat: keptFormat(state.plan, sampleFormat) },
      };
    }
    case "start":
      if (state.phase !== "ready" || !canConfirm(state.plan, state.choices)) {
        return state;
      }

      return {
        phase: "running",
        plan: state.plan,
        choices: state.choices,
        token: action.token,
        progress: { done: 0, total: included(state.plan, state.choices).length, current: null },
      };
    case "progress": {
      if (state.phase !== "running" || action.progress.token !== state.token) {
        return state;
      }

      const { done, total, current } = action.progress;

      // Never let the bar go backwards.
      return { ...state, progress: { done: Math.max(state.progress.done, Math.min(done, total)), total, current } };
    }
    case "pasted": {
      if (state.phase !== "running") {
        return state;
      }

      const { result } = action;
      if ("error" in result) {
        const error: SheetState = {
          phase: "error",
          plan: state.plan,
          choices: state.choices,
          message: result.error,
          details: result.details ?? undefined,
          retry: action.changed,
        };
        return action.changed && result.changedArchive ? { ...error, changedArchive: result.changedArchive } : error;
      }
      return {
        phase: "done",
        plan: state.plan,
        choices: state.choices,
        sounds: result.sounds,
        description: result.description,
      };
    }
    case "jobEnded":
      if (state.phase !== "running") {
        return state;
      }

      return jobEndState(state.plan, state.choices, action.outcome, action.message);
    case "failed":
      if (state.phase === "done" || state.phase === "error") {
        return state;
      }

      return {
        phase: "error",
        plan: state.plan,
        choices: state.choices,
        message: action.message,
        details: action.details,
        retry: false,
      };
    case "replan":
      if (state.phase !== "error") {
        return state;
      }

      return { phase: "planning", plan: null, choices: state.choices, chosenWith: state.plan };
    case "retry": {
      // Reuse the old plan instead of going through planning. If some sounds
      // went in, the target changed and planOutdated triggers a quiet replan
      // that keeps the choices.
      if ((state.phase !== "done" && state.phase !== "error") || !state.plan || !state.choices) {
        return state;
      }

      const failed = failedSounds(state);
      if (!failed.length) {
        return state;
      }

      const earlier: Earlier =
        state.phase === "error"
          ? { sounds: [], refusal: state.message }
          : {
              sounds: failed.map(({ sound, choice, error }) => ({
                soundId: sound.soundId,
                name: sound.name,
                kind: choice.kind,
                error,
              })),
              refusal: null,
            };
      return {
        phase: "ready",
        plan: state.plan,
        choices: retryChoices(state.plan, state.choices, failed, action.kind),
        earlier,
      };
    }
  }
}

/**
 * Whether the plan is stale and the sheet should quietly replan.
 *
 * Checks the target's editRevision, and the source's editRevision when the
 * source is open in this window. Edits to the source can change its sequences'
 * tracks.
 */
export function planOutdated(
  plan: PastePlan,
  target: { editRevision: number } | null,
  source: { editRevision: number } | null = null,
): boolean {
  return (
    (target !== null && target.editRevision !== plan.editRevision) ||
    (source !== null && typeof plan.sourceRevision === "number" && source.editRevision !== plan.sourceRevision)
  );
}

/**
 * Whether the host refused a paste because the target changed since the plan.
 * Retry may work then.
 *
 * A true changed flag from the host decides it. Otherwise revision is
 * compared with the plan's. revision is the target's current editRevision.
 * Pass null when the target's tab has closed.
 */
export function changedSince(
  refusal: { error: string; changed?: boolean },
  plan: PastePlan,
  revision: number | null,
): boolean {
  return refusal.changed === true || (revision !== null && revision !== plan.editRevision);
}

/** A unique token that tags this paste's progress events. */
export function pasteToken(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // randomUUID needs a secure context. Fall through to the fallback.
  }
  return (
    "paste-" +
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 10)
  );
}
