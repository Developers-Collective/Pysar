// The words of problem reports: the report sheet and the notice after a run
// that ended badly.

// The developer's Discord name. Users send the saved zip there in a DM.
export const DEVELOPER = "ogu_99";

export const REPORT_TITLE = "Report a problem";
export const SAVED_TITLE = "Report saved";
export const COLLECTING = "Collecting the log and recent actions…";
export const HOW_IT_WORKS =
  "Saves logs and recent actions as a zip archive. File paths are anonymized. Nothing is sent automatically.";
export const PREPARE_FAILED = "Couldn't collect the report";
export const SAVE_FAILED = "Couldn't save the report";

/** Describe a report's file in its row, like "Application log" for ui.log. */
export function fileLabel(name: string): string {
  switch (name) {
    case "about.txt":
      return "Version, OS and archive formats";
    case "actions.txt":
      return "Recent UI actions";
    case "edits.txt":
      return "Archive edit history";
    case "calls.txt":
      return "Host RPC calls";
    case "ui.log":
      return "Application log";
    case "crash.txt":
      return "Crash traceback";
    default:
      return name;
  }
}

/**
 * The saved report's instruction, split around the two names that the sheet
 * sets in monospace: the zip's file name and DEVELOPER. Joined, the parts
 * read "Send report-crash.zip to ogu_99 on Discord with a short note on what
 * happened."
 */
export const SEND_TO = {
  start: "Send",
  middle: "to",
  end: "on Discord with a short note on what happened.",
} as const;

/** Say how the last run ended, for the notice at the next start. */
export const endedTitle = (kind: "crash" | "freeze"): string =>
  kind === "crash" ? "Pysar quit unexpectedly last time." : "Pysar stopped responding last time.";
