// Text and log output for ViewBoundary.tsx. React unmounts everything up to the nearest error
// boundary. Without one, a single view's crash blanks the window.
//
// Lazy chunks like the sequence editor (lazyView.ts) fail to load after a rebuild or an update
// while the window is open, because the old chunk is gone from dist/. Engines cache a failed
// import. Only reloading the window fixes it.

/** Max characters shown in the panel, and written to the log */
const SHOWN = 600;
const LOGGED = 4000;

/** Failed dynamic import messages from WebKit, Chromium and Firefox, plus Vite's for a chunk's CSS */
const CHUNK_FAILURES = [
  /Importing a module script failed/i,
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Unable to preload CSS/i,
];

const messageOf = (error: unknown): string => {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return error === undefined || error === null ? "" : String(error);
};

/** The error message, truncated to SHOWN */
export function errorText(error: unknown): string {
  const text = messageOf(error).trim() || "Unknown error.";
  return text.length > SHOWN ? `${text.slice(0, SHOWN - 1)}…` : text;
}

/** Whether the error is a failed chunk load */
export function isChunkLoadError(error: unknown): boolean {
  const text = messageOf(error);
  return CHUNK_FAILURES.some(pattern => pattern.test(text));
}

/** The log entry for desktop.logPageError: view, error, stack and component stack */
export function boundaryReport(view: string, error: unknown, componentStack?: string | null): string {
  const name = error instanceof Error ? `${error.name}: ` : "";
  const stack = error instanceof Error && error.stack ? `\n${error.stack}` : "";
  const where = componentStack ? `\nIn:${componentStack}` : "";
  return `The ${view} ran into a problem: ${name}${messageOf(error) || "an unknown error"}${stack}${where}`.trim().slice(0, LOGGED);
}

/** Whether the reset keys changed, like a different sound. The boundary then retries on its own. */
export function keysChanged(previous: readonly unknown[] = [], next: readonly unknown[] = []): boolean {
  return previous.length !== next.length || previous.some((key, index) => !Object.is(key, next[index]));
}
