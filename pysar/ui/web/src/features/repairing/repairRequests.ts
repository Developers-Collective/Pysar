// Requests for the Repair sheet. Check archive and the sound list's problem
// notice request it, and so does Try to repair after an archive fails to open.
// Only one sheet shows at a time.

import type { RepairTarget } from "../../../shared/repairs";
import { closeRepairSession, tryRepairArchive } from "./repairHost";

/** A request to show the Repair sheet for an archive. */
export interface RepairRequest {
  archiveId: string;

  /** Changes with every request, even for the same archive. */
  nonce: number;
}

let current: RepairRequest | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

export function subscribeRepairRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const currentRepairRequest = (): RepairRequest | null => current;

function show(request: RepairRequest | null): void {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Open the Repair sheet for an archive. Nothing happens while a sheet is open,
 * even one for another archive.
 */
export function openRepair(archiveId: string): void {
  if (!current) {
    show({ archiveId, nonce: ++nonce });
  }
}

/**
 * Close the sheet that request opened. The host lets go of the sheet's
 * findings and its original archive. A request whose sheet is already closed
 * does nothing.
 */
export function closeRepair(request: RepairRequest): void {
  if (current !== request) {
    return;
  }

  void closeRepairSession(request.archiveId).catch(() => {});
  show(null);
}

/**
 * Read a damaged archive past its damage, open it in a tab and show the Repair
 * sheet for it. An archive inside a ROM opens like the ROM's other archives.
 *
 * Resolves to an error when nothing could be read, and to null otherwise. When
 * the tab doesn't open, the host reports that on its own.
 */
export async function tryRepair(target: RepairTarget): Promise<{ error: string; details?: string | null } | null> {
  const tried = await tryRepairArchive(target);
  if (tried?.error !== undefined) {
    return tried;
  }

  if (tried) {
    openRepair(tried.id);
  }

  return null;
}
