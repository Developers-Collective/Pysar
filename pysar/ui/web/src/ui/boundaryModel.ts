// Text and log output for ViewBoundary. React unmounts everything up to the
// nearest boundary. Without one, a single view's crash blanks the window.
//
// A rebuild or update can remove a lazy view's unloaded chunk from dist/.
// Engines cache the failed import. Only reloading the window fixes it.

import { UNKNOWN_VIEW_ERROR } from "./shellWords";

// Limit panel text to 600 characters so the recovery controls stay visible.
const SHOWN = 600;

// Keep up to 4000 characters of stack traces in each log entry.
const LOGGED = 4000;

// Recognize dynamic import failures from WebKit, Chromium and Firefox. Vite
// also reports failures when preloading a chunk's CSS.
const CHUNK_FAILURES = [
  /Importing a module script failed/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
];

const messageOf = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message || error.name;
  }

  if (typeof error === "string") {
    return error;
  }

  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }

  if (error === undefined || error === null) {
    return "";
  }

  return String(error);
};

/**
 * Return an error's message for the panel, cut to at most 600 characters
 * including the ellipsis.
 */
export function errorText(error: unknown): string {
  const text = messageOf(error).trim() || UNKNOWN_VIEW_ERROR;

  return text.length > SHOWN ? `${text.slice(0, SHOWN - 1)}…` : text;
}

/** Return whether error is a failed chunk load that only a reload fixes. */
export function isChunkLoadError(error: unknown): boolean {
  const text = messageOf(error);

  return CHUNK_FAILURES.some(pattern => pattern.test(text));
}

/** Format a view crash for the host log, with JavaScript and React stacks. */
export function boundaryReport(view: string, error: unknown, componentStack?: string | null): string {
  const name = error instanceof Error ? `${error.name}: ` : "";
  const stack = error instanceof Error && error.stack ? `\n${error.stack}` : "";
  const where = componentStack ? `\nIn:${componentStack}` : "";
  const message = messageOf(error) || "an unknown error";
  const report = `The ${view} ran into a problem: ${name}${message}${stack}${where}`;

  return report.trim().slice(0, LOGGED);
}

/** Return whether any reset key changed. A change retries the view. */
export function keysChanged(previous: readonly unknown[] = [], next: readonly unknown[] = []): boolean {
  return previous.length !== next.length || previous.some((key, index) => !Object.is(key, next[index]));
}
