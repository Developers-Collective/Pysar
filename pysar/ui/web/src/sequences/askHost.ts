// The host answers null when a newer request replaced this one. That request may have come
// from another page. A null therefore gets one retry.

const AGAIN_MS = 400;

/** Asks after a delay and retries once on a null answer.

    answer gets null only after two nulls. Returns a function that cancels the request. */
export function askHost<T>(ask: () => Promise<T | null>, delay: number, answer: (result: T | null) => void, fail: (reason: unknown) => void): () => void {
  let active = true, timer = 0;
  const send = (again: boolean) => {
    ask().then(result => {
      if (!active) return;
      if (!result && !again) timer = window.setTimeout(() => send(true), AGAIN_MS);
      else answer(result);
    }).catch(reason => { if (active) fail(reason); });
  };
  timer = window.setTimeout(() => send(false), delay);
  return () => { active = false; window.clearTimeout(timer); };
}
