// Background jobs from the host, and what the jobs indicator and its tray show
// of them. Plain functions without React, so the tests can load them.

import type { PastedSound, SoundTransfer } from "../../../shared/pasting";
import { count } from "../../core/wording/words";

/** check: a diagnosis that runs long. convert: a sound changing its type. */
export type JobKind = "export" | "paste" | "check" | "convert";

/** Job lifecycle state. "issues" means completed with some sounds omitted. */
export type JobState = "running" | "done" | "issues" | "failed" | "cancelled";

/** A sound omitted from a job, with its error when known. */
export interface SkippedSound {
  soundId: number;
  name: string;
  error: string | null;
}

/** Export results used to reveal files and report skipped sounds. */
export interface ExportJobResult {
  /** The token for desktop.revealSoundExport. null when nothing was written. */
  token?: string | null;
  folder?: string;

  /** Number of sounds written. */
  written?: number;
  skipped?: SkippedSound[];
}

/** Paste results used to undo, retry and show outcomes for each sound. */
export interface PasteJobResult {
  /** Edit name, like "Paste 3 sounds". */
  description?: string;

  /**
   * Where desktop.jumpToHistory goes to undo the paste. A type change's
   * result has it too.
   */
  undo?: { position: number; revision: number } | null;

  /** Outcome for each sound in the paste sheet. */
  sounds?: PastedSound[];
  skipped?: SkippedSound[];

  /** Original sound transfer used to retry the paste. */
  transfer?: SoundTransfer;

  /**
   * Whether the host refused the paste because an archive changed since the
   * plan. Planning again can work then.
   */
  changed?: boolean;
}

/** A host job with progress and any follow-up actions. */
export interface Job {
  id: string;
  kind: JobKind;

  /** Job description, like "Exporting 120 sounds as WAV". */
  title: string;

  /** Short activity label for the indicator, like "Exporting". */
  verb: string;
  archiveId: string;
  archiveTitle: string;
  state: JobState;
  done: number;
  total: number;

  /** Completed share of the job, from 0 to 1. */
  progress: number;

  /** Current file or sound. null means no item is active. */
  current: string | null;

  /** Whether cancellation was requested but the job has not stopped. */
  cancelling: boolean;

  /** Result summary with counts. null while the job is unfinished. */
  summary: string | null;

  /**
   * Whether the job's progress is unknown, like a diagnosis's. Such a job
   * shows no share and can't be cancelled.
   */
  indeterminate?: boolean;
  result: ExportJobResult & PasteJobResult;

  /** Start time in seconds since the Unix epoch. */
  started: number;
  finished: number | null;
}

/** Complete job list sent to a window, newest first. */
export interface JobList {
  jobs: Job[];
}

export const isRunning = (job: Job): boolean => job.state === "running";

/**
 * Return whether a job finished with issues or failed. Such a job stays in
 * the tray until it's dismissed.
 */
export const hasProblem = (job: Job): boolean => job.state === "issues" || job.state === "failed";

/** Return the whole percent done. A running job shows 99 at most. */
export function jobPercent(job: Job): number {
  const percent = Math.floor(Math.max(0, Math.min(1, job.progress)) * 100);
  return isRunning(job) ? Math.min(99, percent) : percent;
}

/**
 * Return how much of the running jobs is done, from 0 to 1. Each job counts
 * the same, whatever its size.
 */
export function runningShare(jobs: readonly Job[]): number {
  const running = jobs.filter(isRunning);
  if (!running.length) {
    return 0;
  }

  let sum = 0;
  for (const job of running) {
    sum += Math.max(0, Math.min(1, job.progress));
  }

  return sum / running.length;
}

/** Return the whole percent done of the running jobs, 99 at most. */
function runningPercent(jobs: readonly Job[]): number {
  return Math.min(99, Math.floor(runningShare(jobs) * 100));
}

/**
 * Format the label of the indicator's pill: "Exporting 46%" for one running
 * job and "2 jobs (46%)" for several. A lone job whose progress isn't known
 * shows only its verb, like "Checking". Return null while no job runs.
 */
export function indicatorLabel(jobs: readonly Job[]): string | null {
  const running = jobs.filter(isRunning);
  const [only] = running;
  if (!only) {
    return null;
  }

  if (running.length === 1 && only.indeterminate) {
    return only.verb;
  }

  const percent = runningPercent(running);
  if (running.length === 1) {
    return `${only.verb} ${percent}%`;
  }

  return `${running.length} jobs (${percent}%)`;
}

/** What the toolbar's jobs indicator shows: nothing, a pill or a dot. */
export type Indicator =
  | { kind: "hidden" }
  | {
      kind: "running";
      label: string;
      share: number;
    }
  | {
      kind: "finished";

      /** Whether a job with issues or a failed job is still in the list. */
      problem: boolean;

      /** How many finished jobs the tray hasn't shown yet. */
      unseen: number;
    };

/**
 * Return what the toolbar's indicator shows. A pill shows while jobs run. A
 * dot shows for problems and for finished jobs whose IDs aren't in seen.
 * Otherwise the indicator is hidden.
 */
export function indicatorOf(jobs: readonly Job[], seen: ReadonlySet<string>): Indicator {
  const label = indicatorLabel(jobs);
  if (label !== null) {
    return { kind: "running", label, share: runningShare(jobs) };
  }

  const unseen = jobs.filter(job => !isRunning(job) && !seen.has(job.id)).length;
  const problem = jobs.some(hasProblem);
  if (!unseen && !problem) {
    return { kind: "hidden" };
  }

  return { kind: "finished", problem, unseen };
}

/** Format the indicator's accessible name, like "Jobs: 2 running, 46%". */
export function indicatorName(jobs: readonly Job[], seen: ReadonlySet<string>): string {
  const running = jobs.filter(isRunning).length;
  if (running) {
    return `Jobs: ${running} running, ${runningPercent(jobs)}%`;
  }

  const problems = jobs.filter(hasProblem).length;
  if (problems === 1) {
    return "Jobs: 1 needs attention";
  }

  if (problems) {
    return `Jobs: ${problems} need attention`;
  }

  const unseen = jobs.filter(job => !seen.has(job.id)).length;
  return `Jobs: ${unseen} finished`;
}

/**
 * Split jobs into the tray's sections: the running jobs in start order and
 * the finished ones with the newest first.
 */
export function trayGroups(jobs: readonly Job[]): { running: Job[]; recent: Job[] } {
  const running = jobs.filter(isRunning).sort((a, b) => a.started - b.started);
  const recent = jobs
    .filter(job => !isRunning(job))
    .sort((a, b) => (b.finished ?? b.started) - (a.finished ?? a.started));

  return { running, recent };
}

/**
 * Format how far a job got, like "46 of 120". The item in progress counts.
 * Return null for a job without a total.
 */
export function countText(job: Job): string | null {
  if (!job.total) {
    return null;
  }

  const inProgress = job.current === null ? 0 : 1;
  const at = Math.min(job.done + inProgress, job.total);
  return `${count(at)} of ${count(job.total)}`;
}

export type FollowUp = "reveal" | "undo" | "seeWhich" | "retry" | "review" | "details";

/**
 * Return what a finished job offers, the main action first.
 *
 * Pass undone when the job's edit was undone already. Pass retry when this
 * window still has the paste sheet's choices for the job.
 */
export function followUps(
  job: Job,
  { undone = false, retry = false }: { undone?: boolean; retry?: boolean } = {},
): FollowUp[] {
  if (isRunning(job) || job.state === "cancelled") {
    return [];
  }

  const skipped = job.result.skipped?.length ?? 0;
  const found: FollowUp[] = [];
  if (job.kind === "export" && job.result.token && job.state !== "failed") {
    found.push("reveal");
  }

  if ((job.kind === "paste" || job.kind === "convert") && job.result.undo && !undone && job.state !== "failed") {
    found.push("undo");
  }

  if (skipped && hasProblem(job)) {
    found.push("seeWhich");
  }

  if (job.kind === "paste" && job.state === "failed" && job.result.changed) {
    found.push("review");
  } else if (job.kind === "paste" && retry && hasProblem(job)) {
    found.push("retry");
  }

  if (job.state === "failed" && !skipped && !found.includes("review")) {
    found.push("details");
  }

  return found;
}

const FOLLOW_UP_LABELS: Record<Exclude<FollowUp, "reveal">, string> = {
  undo: "Undo",
  seeWhich: "See which",
  retry: "Retry…",
  review: "Review…",
  details: "Details",
};

/**
 * Return the button label of a follow-up. revealLabel is the system's own
 * label for reveal, like "Show in Explorer".
 */
export function followUpLabel(followUp: FollowUp, revealLabel: string): string {
  if (followUp === "reveal") {
    return revealLabel;
  }

  return FOLLOW_UP_LABELS[followUp];
}

/**
 * Return the jobs that finished since the last list. Only jobs that this
 * window saw running count.
 */
export function newlyFinished(before: readonly Job[], after: readonly Job[]): Job[] {
  const running = new Set(before.filter(isRunning).map(job => job.id));
  return after.filter(job => !isRunning(job) && running.has(job.id));
}
