import type { SoundTransfer } from "../../shared/pasting";

// Store for the pending paste request. Requests come from Paste (usePasteCommands) and from
// drops (useSoundDrag and IncomingDrag). PasteSheetHost shows the latest one.

/** "drag" after a drop, where the sheet expects the stack to be dragged again. "paste" from the
    Edit menu, where the button is the main action. */
export type PasteVariant = "drag" | "paste";

/** nonce makes repeated requests for the same sounds distinct. */
export interface PasteRequest {
  transfer: SoundTransfer;
  targetId: string;
  variant: PasteVariant;
  nonce: number;
}

let latest: PasteRequest | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

export function requestPaste(transfer: SoundTransfer, targetId: string, variant: PasteVariant): void {
  latest = { transfer, targetId, variant, nonce: ++nonce };
  for (const listener of listeners) listener();
}

/** Clears request if it's still the current one. */
export function dismissPaste(request: PasteRequest): void {
  if (latest?.nonce !== request.nonce) return;
  latest = null;
  for (const listener of listeners) listener();
}

/** For useSyncExternalStore. */
export function subscribePasteRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentPasteRequest(): PasteRequest | null {
  return latest;
}
