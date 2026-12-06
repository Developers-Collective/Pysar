import type { ArchiveError } from "../../shared/archives";
import { errorMessage } from "./common";

const listeners = new Set<(error: ArchiveError) => void>();

/** Call listener for every error or notice. Return an unsubscribe function. */
export function onPageError(listener: (error: ArchiveError) => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** Show an error that already has its title, message and kind. */
export function publishPageError(error: ArchiveError): void {
  for (const listener of listeners) {
    listener(error);
  }
}

/** Show an error under title. The message comes from the thrown reason. */
export function showError(title: string, reason: unknown): void {
  for (const listener of listeners) {
    listener({ title, message: errorMessage(reason) });
  }
}

/** Show a notice: a quieter message for a partial failure. */
export function showNotice(title: string, message = ""): void {
  for (const listener of listeners) {
    listener({ title, message, kind: "notice" });
  }
}
