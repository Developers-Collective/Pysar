// Requests to open the report sheet from Help > Report a problem, from an
// error's Report or from the notice after a run that ended badly. Only one
// sheet shows at a time.

import type { ReportContext } from "../../core/problemReports";

/** A request to show the report sheet. */
export interface ReportRequest {
  context: ReportContext;

  /** Tells apart two requests with the same context. */
  nonce: number;
}

let current: ReportRequest | null = null;
let nonce = 0;
const listeners = new Set<() => void>();

export function subscribeReportRequests(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export const currentReportRequest = (): ReportRequest | null => current;

function show(request: ReportRequest | null): void {
  current = request;
  for (const listener of listeners) {
    listener();
  }
}

/** Open the report sheet. Nothing happens while a sheet is open. */
export function openReport(context: ReportContext): void {
  if (!current) {
    show({ context, nonce: ++nonce });
  }
}

/** Close the sheet that request opened, unless it's closed already. */
export function closeReport(request: ReportRequest): void {
  if (current === request) {
    show(null);
  }
}
