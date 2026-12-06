// Replace waves: opens the sheet that lists a sequence sound's waves. The
// right-click menu, Details, the toolbar and the command box open it through
// openReplaceWaves().

import { type ReactElement, useCallback, useSyncExternalStore } from "react";
import { SequenceWavesSheet, type WavesRequest } from "./SequenceWavesSheet";

type Shown = WavesRequest & { nonce: number };

let current: Shown | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

function show(request: Shown | null): void {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** Open the Replace waves sheet for a sequence sound of an archive. */
export function openReplaceWaves(sessionId: string, soundId: number, name: string): void {
  show({ sessionId, soundId, name, nonce: ++nonce });
}

/** App mounts this once. It renders the sheet while one is open. */
export function ReplaceWavesHost(): ReactElement | null {
  const request = useSyncExternalStore(subscribe, () => current);

  // Stable for one request, so an older sheet can't close a newer one.
  const close = useCallback(() => {
    if (current === request) {
      show(null);
    }
  }, [request]);
  if (!request) {
    return null;
  }

  return <SequenceWavesSheet key={request.nonce} request={request} onClose={close} />;
}
