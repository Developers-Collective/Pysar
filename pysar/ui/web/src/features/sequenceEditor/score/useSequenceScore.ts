// Ask the host for the draft's score from the shown label (getSequenceScore).
// The request goes out SETTLE_MS after the code last changed, once the code
// is free of mistakes. The previous score stays in view until the new one
// arrives. An answer to an older request is dropped. While the draft has
// mistakes, the last score stays in view but dimmed.

import { useEffect, useRef, useState } from "react";
import type { SequenceApplyRequest } from "../../../../shared/sequences";
import { errorMessage } from "../../../core/common";
import { askHost } from "../../../core/useHostFetch";
import { getSequenceScore } from "../sequenceHost";
import { buildModel, type ScoreModel } from "./scoreModel";
import type { ScoreStatus } from "./scoreViewTypes";
import { MML_HAS_ERRORS } from "./scoreWords";

export type ScoreRequest = Required<SequenceApplyRequest>;

/** The score request state and the last usable host answer. */
export interface ScoreState {
  status: ScoreStatus;
  model: ScoreModel | null;
  message: string;

  /** The text the score's line numbers refer to. */
  source: string | null;
}
export type ScoreResult = ScoreState & { retry(): void };

// The wait after the last code change before the request goes out, in ms.
const SETTLE_MS = 220;

// An error that starts with a line number is a mistake in the MML. Any other
// error comes from the host.
const MISTAKE = /^Line \d+:/;

/**
 * Fetch the score for request and keep the last score that arrived.
 *
 * Pass a null request while the MML has mistakes. invalid then holds the
 * message to show. A new editRevision asks again for the same request.
 * retry() asks again after a failure.
 */
export function useSequenceScore(
  archiveId: string,
  soundId: number,
  request: ScoreRequest | null,
  editRevision: number,
  publicLabels: () => Set<string>,
  invalid: string,
): ScoreResult {
  const [state, setState] = useState<ScoreState>({ status: "loading", model: null, message: "", source: null });
  const first = useRef(true);

  // retry() raises attempt. The new key sends the request again.
  const [attempt, setAttempt] = useState(0);
  const key = request
    ? "" +
      request.focusLabel +
      "\u0000" +
      request.entryLabel +
      "\u0000" +
      request.fingerprint +
      "\u0000" +
      editRevision +
      "\u0000" +
      attempt +
      "\u0000" +
      request.source
    : null;
  useEffect(() => {
    if (!request) {
      setState(old => ({ ...old, status: "stale", message: invalid || MML_HAS_ERRORS }));
      return;
    }
    setState(old => (old.model ? { ...old, status: "updating" } : { ...old, status: "loading" }));
    const delay = first.current ? 0 : SETTLE_MS;
    first.current = false;
    return askHost(
      () => getSequenceScore(archiveId, soundId, request),
      delay,
      result => {
        // The host answered null twice. A newer request replaced this one
        // both times, or the host has no score for this sound.
        if (!result) {
          setState(old =>
            old.model
              ? { ...old, status: "ready" }
              : {
                  status: "missing",
                  model: null,
                  message: "",
                  source: null,
                },
          );
        } else if ("error" in result) {
          const mistake = MISTAKE.test(result.error);
          setState(old => ({ ...old, status: mistake ? "stale" : "error", message: result.error }));
        } else {
          setState({
            status: "ready",
            model: buildModel(result, publicLabels()),
            message: "",
            source: request.source,
          });
        }
      },
      reason =>
        setState(old => ({
          ...old,
          status: old.model ? "error" : "missing",
          message: errorMessage(reason),
        })),
    );
  }, [archiveId, soundId, key]);
  useEffect(() => {
    if (!request && invalid) {
      setState(old => (old.status === "stale" ? { ...old, message: invalid } : old));
    }
  }, [invalid, request]);
  return {
    ...state,
    retry: () => {
      first.current = true;
      setAttempt(n => n + 1);
    },
  };
}
