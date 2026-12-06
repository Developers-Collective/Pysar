import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

/**
 * What the status bar shows as selected.
 */
export type StatusSelection = { id: number | null; name: string } | { text: string };

/**
 * A keyboard hint, like "Space Play". A hint without keys is a plain phrase.
 */
export interface StatusHint {
  keys?: string;
  label: string;
}

/**
 * A view's own readout on the right, like the editor's "Ln 4, Col 7". run makes
 * it a button.
 */
export interface StatusReadout {
  key: string;
  text: string;
  title?: string;
  mono?: boolean;

  /** Defaults to READOUT_PRIORITY. */
  priority?: number;
  run?(): void;
}

/** Selection, counts and controls published by the active view. */
export interface ViewStatus {
  selection: StatusSelection | null;

  /** Like ["6,781 sounds", "120 shown"]. The first reads as the total. */
  counts: readonly string[];
  countsTitle?: string;

  /**
   * The view's own state after the counts, like the editor's unapplied draft.
   * dirty takes the unsaved color.
   */
  note?: { text: string; dirty: boolean } | null;
  readouts?: readonly StatusReadout[];
  hints: readonly StatusHint[];
}

// status has the view's latest callbacks. shown is the object the bar renders.
// shown only changes when the words do.
interface Told {
  status: ViewStatus;
  shown: ViewStatus;
  text: string;
  owner: object;
}

const told = new Map<string, Told>();
const listeners = new Set<() => void>();

function changed(): void {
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

/** Subscribe to an archive's latest published view status, or null. */
export function useToldStatus(archiveId: string | null): ViewStatus | null {
  const snapshot = (): ViewStatus | null => {
    if (archiveId === null) {
      return null;
    }

    return told.get(archiveId)?.shown ?? null;
  };

  return useSyncExternalStore(subscribe, snapshot);
}

/**
 * Run the action of the readout with this key. The action comes from the
 * status that the view told last. The bar may still show an older status with
 * the same words.
 */
export function runReadout(archiveId: string, key: string): void {
  const readouts = told.get(archiveId)?.status.readouts ?? [];
  readouts.find(readout => readout.key === key)?.run?.();
}

/**
 * Show a view's status in the status bar while the view is mounted. The bar
 * renders again only when the words change. Pass null to let a nested view
 * publish its status, such as the sequence editor's document.
 */
export function useViewStatus(archiveId: string, status: ViewStatus | null): void {
  // An old view must not clear the status claimed by its replacement.
  const owner = useRef({}).current;

  // Publish before paint. With equal text the bar keeps its snapshot. The
  // stored status still takes the newest action callbacks.
  useLayoutEffect(() => {
    const last = told.get(archiveId);
    if (status === null) {
      if (last?.owner !== owner) {
        return;
      }

      told.delete(archiveId);
      changed();

      return;
    }

    const text = JSON.stringify(status);
    if (last?.owner === owner && last.text === text) {
      last.status = status;
      return;
    }

    told.set(archiveId, { status, shown: status, text, owner });
    changed();
  });

  // Release only this mount's claim when its archive changes or it unmounts.
  useLayoutEffect(
    () => () => {
      if (told.get(archiveId)?.owner !== owner) {
        return;
      }

      told.delete(archiveId);
      changed();
    },
    [archiveId, owner],
  );
}
