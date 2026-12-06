import { useSyncExternalStore } from "react";
import { showError } from "../../core/pageErrors";
import { plural } from "../../core/wording/words";
import { RESTORE_FAILED } from "../../ui/shellWords";
import { getLastSession, restoreSavedSession } from "./startHost";

/** Counts of tabs and windows from the previous run that can be restored. */
export interface SessionOffer {
  tabs: number;
  windows: number;
}

// The offer behind Restore previous session, kept outside React.
let offer: SessionOffer | null = null;
const listeners = new Set<() => void>();

function setOffer(next: SessionOffer | null): void {
  offer = next;
  for (const listener of listeners) {
    listener();
  }
}

// Each new subscriber asks the host again. The File menu may have restored
// the session since the last answer.
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void getLastSession().then(setOffer, () => {});

  return () => {
    listeners.delete(listener);
  };
}

/** Return the previous session on offer. Null without one or once restored. */
export function useLastSession(): SessionOffer | null {
  return useSyncExternalStore(subscribe, () => offer);
}

/**
 * Open the previous session's tabs again.
 *
 * The offer disappears at once, before the host has opened the tabs.
 */
export function restoreLastSession(): void {
  setOffer(null);
  void restoreSavedSession().catch(error => showError(RESTORE_FAILED, error));
}

/** Format the restore offer as "3 tabs" or "5 tabs in 2 windows". */
export function sessionSize(session: SessionOffer): string {
  const tabs = plural(session.tabs, "tab");
  if (session.windows > 1) {
    return `${tabs} in ${plural(session.windows, "window")}`;
  }

  return tabs;
}
