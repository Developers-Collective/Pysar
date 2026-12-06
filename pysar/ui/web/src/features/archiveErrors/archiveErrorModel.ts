import type { ArchiveError } from "../../../shared/archives";
import type { RepairTarget } from "../../../shared/repairs";

/**
 * How many errors show at most.
 */
export const SHOWN = 3;

/** An error in the list. Its key tells it apart when it's dismissed. */
export interface ShownError extends ArchiveError {
  key: number;

  /** Key of the target that Try to repair is reading. */
  repairing?: string;
}

/**
 * Return whether the page sees an error for the first time, and remember its
 * id in heard.
 *
 * An error that arrives as an event and is then taken from the host's queue
 * shows only once. An error without an id is always new. The page's own
 * errors have no id.
 */
export function firstHearing(heard: Set<string>, error: ArchiveError): boolean {
  if (error.id === undefined) {
    return true;
  }

  if (heard.has(error.id)) {
    return false;
  }

  heard.add(error.id);
  return true;
}

/** Add error at the end of the list. Only the latest SHOWN errors stay. */
export const withError = (shown: readonly ShownError[], error: ArchiveError, key: number): ShownError[] =>
  [...shown, { ...error, key }].slice(-SHOWN);

/**
 * Return the label of a target's repair button. The label names the archive
 * when the error offers several archives of a ROM for repair.
 */
export const repairButton = (target: RepairTarget, targets: readonly RepairTarget[]): string =>
  targets.length > 1 ? `Try to repair ${target.name}…` : "Try to repair…";

const targetKey = (target: RepairTarget): string => `${target.path}\n${target.inner ?? ""}`;

/** Mark the error as reading target. Pass null once the repair has stopped. */
export function repairing(error: ShownError, target: RepairTarget | null): ShownError {
  return { ...error, repairing: target ? targetKey(target) : undefined };
}

export const isRepairing = (error: ShownError, target: RepairTarget): boolean => error.repairing === targetKey(target);

/**
 * Return the error after Try to repair read nothing usable from target.
 *
 * The error then shows reason and no longer offers that target. When the
 * error offered several targets, the message starts with the target's name.
 */
export function repairFailed(
  error: ShownError,
  target: RepairTarget,
  reason: string,
  details?: string | null,
): ShownError {
  const offered = error.repairs ?? [];
  const left = offered.filter(each => targetKey(each) !== targetKey(target));

  let message = reason;
  if (left.length || offered.length > 1) {
    message = `${target.name}: ${reason}`;
  }

  return {
    ...error,
    message,
    details: details ?? error.details,
    repairs: left.length ? left : undefined,
    repairing: undefined,
  };
}
