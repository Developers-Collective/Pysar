// Host calls for problem reports: gathering a report, saving it as a zip for
// the user to send, and the notice about a run that ended badly. Pysar sends
// nothing itself.

import { host } from "../../core/hostBridge";
import type { ReportContext } from "../../core/problemReports";

/** A text file of a report, like "ui.log", with its size in bytes. */
export interface ReportFile {
  name: string;
  size: number;
}

/** A report the host gathered, ready to save. */
export interface ReportDraft {
  /** Six hex digits, like "7F3A2C". */
  id: string;
  kind: "problem" | "error" | "crash" | "freeze";
  files: ReportFile[];
}

/** How the last run ended badly, at a time in seconds since the epoch. */
export interface EndedRun {
  kind: "crash" | "freeze";
  at: number;
}

export const prepareReport = (context: ReportContext): Promise<ReportDraft> => host("prepareReport", context);
export const discardReport = (id: string): Promise<void> => host("discardReport", id);
export const revealReport = (id: string): Promise<void> => host("revealReport", id);
export const endedRun = (): Promise<EndedRun | null> => host("getEndedRun");
export const dismissEndedRun = (): Promise<void> => host("dismissEndedRun");

/** Save a report where the user picks. Resolves to null when they cancel. */
export const saveReport = (id: string): Promise<{ name: string } | null> => host("saveReport", id);
