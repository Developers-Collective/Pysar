// The store of this window's background jobs: the host's list and the jobs
// that the tray has shown. It runs the jobs' follow-ups, shows a toast when a
// job ends in this window and holds the tray's words.

import { host, on } from "../../core/hostBridge";
import { revealLabel } from "../../core/wording/words";
import { jumpToHistory } from "../../core/workspace/archiveHost";
import { errorToast, showToast, type Toast } from "../../ui/notify/Toasts";
import { undoFailed } from "../../ui/notify/undo";
import { canRetryPasteJob, requestPaste, retryPasteJob } from "../pasting/pasteRequests";
import {
  type FollowUp,
  followUpLabel,
  followUps,
  hasProblem,
  isRunning,
  type Job,
  type JobList,
  newlyFinished,
} from "./jobModel";

export const NO_JOBS = "No jobs in this window. Exports and pastes show here while they run.";

/** Format the accessible name of a finished job's dismiss button. */
export const dismissLabel = (title: string): string => `Dismiss ${title}`;

/** Format the accessible name of the list of sounds that a job left out. */
export const leftOutLabel = (title: string): string => `Left out of ${title}`;

/**
 * Format the line that says where and when a job started, like
 * "revo_kart.brsar, started 10:44:12".
 */
export const startedIn = (archive: string, time: string): string => `${archive}, started ${time}`;

/** This window's jobs, and which of them the tray has shown or Undo undid. */
export interface JobsSnapshot {
  jobs: readonly Job[];

  /** IDs of finished jobs already shown in the tray. */
  seen: ReadonlySet<string>;

  /** IDs of jobs whose Undo action has been used. */
  undone: ReadonlySet<string>;
}

/** Callbacks that wait for a job to end. */
interface Waiter {
  /** Whether this window has seen the job in a list from the host. */
  listed: boolean;
  callbacks: ((job: Job | null) => void)[];
}

let snapshot: JobsSnapshot = { jobs: [], seen: new Set(), undone: new Set() };
let listening = false;
const listeners = new Set<() => void>();
const waiting = new Map<string, Waiter>();
const trayRequests = new Set<(jobId: string | null) => void>();

// IDs of the jobs whose end an open sheet shows in place of a toast.
const shownHere = new Set<string>();

function update(changes: Partial<JobsSnapshot>): void {
  snapshot = { ...snapshot, ...changes };
  for (const listener of listeners) {
    listener();
  }
}

function receive(jobs: Job[]): void {
  const before = snapshot.jobs;
  update({ jobs });

  // The toasts go out before the whenJobEnds callbacks below. A sheet that
  // shows a job's end has to call showJobEndHere before the job ends.
  const finished = newlyFinished(before, jobs);
  const quiet = finished.filter(job => shownHere.has(job.id)).map(job => job.id);
  if (quiet.length) {
    update({ seen: new Set([...snapshot.seen, ...quiet]) });
  }

  for (const job of finished) {
    if (!shownHere.has(job.id)) {
      toast(job);
    }
  }

  const listed = new Map(jobs.map(job => [job.id, job]));
  for (const [id, waiter] of waiting) {
    const job = listed.get(id);

    // The ID of a job that the host just started can arrive before the first
    // list that has the job. Keep waiting until a list has it.
    if (!job && !waiter.listed) {
      continue;
    }

    if (job && isRunning(job)) {
      waiter.listed = true;
      continue;
    }

    waiting.delete(id);
    for (const callback of waiter.callbacks) {
      callback(job ?? null);
    }
  }
}

/** Start listening for the host's job lists. Later calls do nothing. */
export function listenToJobs(): void {
  if (listening) {
    return;
  }

  listening = true;
  let heard = false;
  on<JobList>("desktop.jobs", list => {
    heard = true;
    receive(list.jobs);
  });

  // A tab that moved into this window can bring its jobs along. Those jobs
  // started before this page listened, so ask for the list once.
  host<Job[]>("getJobs").then(
    jobs => {
      if (!heard) {
        receive(jobs);
      }
    },
    () => {},
  );
}

/** Call listener after every change. Return a function that unsubscribes. */
export function subscribeJobs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Return the current snapshot. Every change replaces it with a new object. */
export function jobsSnapshot(): JobsSnapshot {
  return snapshot;
}

/**
 * Call callback once the job ends, with the finished job. For a job that has
 * ended already, the callback runs at once. It gets null when the job left
 * this window's list before it ended.
 */
export function whenJobEnds(jobId: string, callback: (job: Job | null) => void): void {
  const job = snapshot.jobs.find(each => each.id === jobId);
  if (job && !isRunning(job)) {
    callback(job);
    return;
  }

  const waiter = waiting.get(jobId) ?? { listed: job !== undefined, callbacks: [] };
  waiter.callbacks.push(callback);
  waiting.set(jobId, waiter);
}

/**
 * Let an open sheet show a job's end in place of the job's toast. The job then
 * counts as seen once it ends.
 *
 * Call the returned function when the sheet closes. A job that ends after that
 * gets its toast as usual.
 */
export function showJobEndHere(jobId: string): () => void {
  shownHere.add(jobId);
  return () => {
    shownHere.delete(jobId);
  };
}

/**
 * Count the finished jobs as seen. The indicator's dot then goes away,
 * unless a problem keeps it.
 */
export function markJobsSeen(): void {
  const finished = snapshot.jobs.filter(job => !isRunning(job) && !snapshot.seen.has(job.id));
  if (finished.length) {
    update({ seen: new Set([...snapshot.seen, ...finished.map(job => job.id)]) });
  }
}

/**
 * Listen for requests to open the tray, with the ID of the job whose details
 * the tray shows or null for none. Return a function that stops listening.
 */
export function onTrayRequested(listener: (jobId: string | null) => void): () => void {
  trayRequests.add(listener);
  return () => {
    trayRequests.delete(listener);
  };
}

/** Open the tray without a job's details. */
export function openJobsTray(): void {
  for (const listener of trayRequests) {
    listener(null);
  }
}

function showInTray(job: Job): void {
  for (const listener of trayRequests) {
    listener(job.id);
  }
}

export function cancelJob(job: Job): void {
  host("cancelJob", job.id).catch((reason: unknown) => showToast(errorToast(reason)));
}

export function dismissJob(job: Job): void {
  host("dismissJob", job.id).catch((reason: unknown) => showToast(errorToast(reason)));
}

/** Return the actions available for a finished job in this window. */
export function jobFollowUps(job: Job): FollowUp[] {
  return followUps(job, {
    undone: snapshot.undone.has(job.id),
    retry: job.kind === "paste" && canRetryPasteJob(job.id),
  });
}

export function followUpText(followUp: FollowUp): string {
  return followUpLabel(followUp, revealLabel());
}

/**
 * Run a follow-up of a job. seeWhich and details open the tray at the job.
 * Inside the tray, the job's row handles those two itself.
 */
export function runFollowUp(job: Job, followUp: FollowUp): void {
  const failed = (reason: unknown): void => showToast(errorToast(reason));
  switch (followUp) {
    case "reveal":
      if (job.result.token) {
        void host("revealSoundExport", job.result.token).catch(failed);
      }
      return;
    case "undo": {
      const undo = job.result.undo;
      if (!undo) {
        return;
      }

      void jumpToHistory(job.archiveId, undo.position, undo.revision).then(answer => {
        if (answer.error !== undefined) {
          showToast({ ...errorToast(answer), text: undoFailed(answer.error) });
        } else {
          update({ undone: new Set([...snapshot.undone, job.id]) });
        }
      }, failed);
      return;
    }
    case "retry":
      retryPasteJob(job.id, job.result, job.summary ?? "");
      return;
    case "review":
      if (!retryPasteJob(job.id, job.result, job.summary ?? "") && job.result.transfer) {
        requestPaste(job.result.transfer, job.archiveId);
      }
      return;
    case "seeWhich":
    case "details":
      showInTray(job);
  }
}

/** Show the toast for a job that ended, with its summary and main follow-up. */
function toast(job: Job): void {
  const offered = jobFollowUps(job);

  // Issues and failures get an error toast. That toast stays until dismissed.
  const shown: Toast = { text: job.summary ?? job.title, error: hasProblem(job) };
  if (offered.includes("undo")) {
    shown.undo = () => runFollowUp(job, "undo");
  }

  const main = offered.find(each => each !== "undo");
  if (main) {
    shown.action = { label: followUpText(main), run: () => runFollowUp(job, main) };
  }

  showToast(shown);
}
