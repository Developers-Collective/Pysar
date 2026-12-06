/** What a problem report is about. Without either, it's about anything. */
export interface ReportContext {
  /** An error the page showed, with its technical text. */
  error?: { text: string; details?: string };

  /** About the last run of Pysar, when it crashed or stopped responding. */
  ended?: boolean;
}

type Reporter = (context: ReportContext) => void;

let reporter: Reporter | null = null;

/** Let open() start problem reports. Return a function that undoes it. */
export function setReporter(open: Reporter): () => void {
  reporter = open;

  return () => {
    if (reporter === open) {
      reporter = null;
    }
  };
}

/** Return whether this window can start a problem report. */
export const canReport = (): boolean => reporter !== null;

/** Open the report sheet for a problem. Without a sheet, nothing happens. */
export function reportProblem(context: ReportContext = {}): void {
  reporter?.(context);
}
