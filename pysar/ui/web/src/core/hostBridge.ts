// Low-level RPC and event bridge to the Python host via pywebview.

interface BridgeError {
  name: string;
  message: string;
  details?: string;
}

type Answer = { value: unknown; error?: undefined } | { error: BridgeError };

interface PywebviewApi {
  call(method: string, params?: Record<string, unknown>): Promise<Answer>;
}

declare global {
  interface Window {
    pywebview?: { api: PywebviewApi };
    __host?: typeof host;
  }
}

// pywebview attaches window.pywebview after page start, so early calls wait on
// this promise. Skip setup in Node when modules are imported under tests.
const api = new Promise<PywebviewApi>(resolve => {
  if (typeof window === "undefined") {
    return;
  }

  if (window.pywebview?.api?.call) {
    resolve(window.pywebview.api);
    return;
  }

  window.addEventListener("pywebviewready", () => resolve(window.pywebview!.api), { once: true });
});

/** Error raised by a host RPC method, carrying optional technical details. */
export class HostError extends Error {
  readonly method: string;
  readonly details?: string;

  constructor(method: string, message: string, type: string, details?: string) {
    super(message);
    this.name = type;
    this.method = method;
    this.details = details;
  }
}

/**
 * Return the sentence that tells the user the host lacks a method.
 *
 * For desktop.getStreamDetails it returns "Pysar can't get stream details in
 * this version."
 */
function unavailableMethod(method: string): string {
  const words = method.replace(/^desktop\./, "").replace(/[A-Z]/g, letter => ` ${letter.toLowerCase()}`);

  return `Pysar can't ${words} in this version.`;
}

/** Error raised when the running host build does not expose an RPC method. */
export class NotAvailableError extends Error {
  readonly method: string;

  constructor(method: string) {
    super(unavailableMethod(method));
    this.name = "Not available yet";
    this.method = method;
  }
}

const warnedMissing = new Set<string>();

/**
 * Call a gui_lib method on the host.
 *
 * Rejects with NotAvailableError when gui_lib reports MissingMethod, and with
 * HostError for any other host failure.
 */
export function call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return api
    .then(bridge => bridge.call(method, params))
    .then(answer => {
      if (!answer.error) {
        return answer.value as T;
      }

      if (answer.error.name === "MissingMethod") {
        // Warn once per method so polling hooks do not spam the console.
        if (!warnedMissing.has(method)) {
          console.warn(`host has no ${method}`);
          warnedMissing.add(method);
        }

        throw new NotAvailableError(method);
      }

      throw new HostError(method, answer.error.message, answer.error.name, answer.error.details);
    });
}

/** Call desktop.<method> on the Python host with positional arguments. */
export function host<T>(method: string, ...args: unknown[]): Promise<T> {
  return call<T>(`desktop.${method}`, { args });
}

/**
 * Call desktop.<method>, returning fallback if the host lacks that method.
 * Real host errors still reject.
 */
export function hostOr<T>(method: string, fallback: T, ...args: unknown[]): Promise<T> {
  return host<T>(method, ...args).catch((error: unknown) => {
    if (error instanceof NotAvailableError) {
      return fallback;
    }

    throw error;
  });
}

// The host sends every event as one "gui:event" CustomEvent. Its detail
// carries the event's name and payload.
const HOST_EVENT = "gui:event";

/**
 * Subscribe to a named host event, like "desktop.archiveState".
 *
 * The listener receives the event's payload. Returns an unsubscribe function.
 */
export function on<T>(event: string, listener: (payload: T) => void): () => void {
  const handler = (dispatched: Event): void => {
    const { detail } = dispatched as CustomEvent<{ name: string; payload: T }>;
    if (detail?.name === event) {
      listener(detail.payload);
    }
  };

  window.addEventListener(HOST_EVENT, handler);

  return () => {
    window.removeEventListener(HOST_EVENT, handler);
  };
}

if (typeof window !== "undefined" && import.meta.env?.DEV) {
  window.__host = host;
}
