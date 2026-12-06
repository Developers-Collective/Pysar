import type { AltoProperties } from "../../../shared/altoEvents";

/**
 * A channel that sends a live preview's property edits to the host.
 */
export function liveEventUpdates(
  send: (patch: AltoProperties) => Promise<{ error: string | null }>,
  report: (error: string) => void,
) {
  let closed = false;
  let sending = false;
  let queued: AltoProperties = {};
  async function drain() {
    if (closed || sending || !Object.keys(queued).length) {
      return;
    }

    sending = true;
    const patch = queued;
    queued = {};
    try {
      const result = await send(patch);
      if (!closed) {
        report(result.error ?? "");
      }
    } catch (error) {
      if (!closed) {
        report(String(error));
      }
    } finally {
      sending = false;
      if (!closed) {
        void drain();
      }
    }
  }
  return {
    update(patch: AltoProperties) {
      if (!closed) {
        Object.assign(queued, patch);
        void drain();
      }
    },
    close() {
      closed = true;
      queued = {};
    },
  };
}
