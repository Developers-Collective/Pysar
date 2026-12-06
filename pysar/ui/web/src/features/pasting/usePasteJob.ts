import { type ActionDispatch, useEffect, useRef } from "react";
import { jobsSnapshot, showJobEndHere, subscribeJobs, whenJobEnds } from "../jobs/jobs";
import type { SheetAction } from "./pasteSheetModel";

/**
 * The job that the sheet's paste became. token tags the progress of that
 * paste. The sheet ignores progress with the token of an older paste.
 */
export interface FollowedJob {
  jobId: string;
  token: string;
}

/**
 * Show a paste job's progress in its open sheet, then its results.
 *
 * The job gets no toast while the sheet is open. When the sheet closes before
 * the job ends, the paste goes on in the background and its toast comes as
 * usual. When the job leaves this window with its tab, the sheet closes.
 */
export function usePasteJob(
  followed: FollowedJob | null,
  dispatch: ActionDispatch<[action: SheetAction]>,
  close: () => void,
): void {
  // close changes with every render. The latest one is called through the ref
  // when the job ends.
  const latestClose = useRef(close);
  latestClose.current = close;

  useEffect(() => {
    if (!followed) {
      return;
    }

    const { jobId, token } = followed;
    let open = true;
    const release = showJobEndHere(jobId);

    const showProgress = () => {
      const job = jobsSnapshot().jobs.find(each => each.id === jobId);
      if (job) {
        dispatch({ type: "progress", progress: { token, done: job.done, total: job.total, current: job.current } });
      }
    };
    const unsubscribe = subscribeJobs(showProgress);
    showProgress();

    // whenJobEnds has no way to unsubscribe. After the cleanup sets open to
    // false, the callback ignores the job's end.
    whenJobEnds(jobId, job => {
      if (!open) {
        return;
      }

      if (!job) {
        latestClose.current();
      } else {
        dispatch({ type: "jobEnded", outcome: job.result, message: job.summary ?? job.title });
      }
    });

    return () => {
      open = false;
      unsubscribe();
      release();
    };
  }, [followed, dispatch]);
}
