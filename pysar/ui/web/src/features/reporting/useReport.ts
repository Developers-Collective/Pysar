// The report sheet's work with the host: gathering the report, then saving
// it as a zip.

import { useEffect, useState } from "react";
import { flushActions } from "../../core/actionTrail";
import type { ReportContext } from "../../core/problemReports";
import { type InlineError, inlineError } from "../../ui/notify/ErrorDetails";
import { prepareReport, type ReportDraft, saveReport } from "./reportHost";
import { PREPARE_FAILED, SAVE_FAILED } from "./reportWords";

/** An error the sheet shows above the report's files. */
export interface SheetProblem extends InlineError {
  title: string;
}

/** Where a report stands in the sheet. */
export type ReportPhase =
  | { name: "collecting" }
  | { name: "ready"; draft: ReportDraft }
  | { name: "saving"; draft: ReportDraft }
  | { name: "saved"; draft: ReportDraft; file: string }
  | { name: "failed"; draft: ReportDraft | null; problem: SheetProblem };

/** A report in the sheet, and saving it. */
export interface Report {
  phase: ReportPhase;
  save(draft: ReportDraft): Promise<void>;
}

/**
 * Gather a report for the sheet and save it where the user picks.
 *
 * The page's last recorded actions reach the host first so the report has them.
 */
export function useReport(context: ReportContext): Report {
  const [phase, setPhase] = useState<ReportPhase>({ name: "collecting" });

  useEffect(() => {
    let live = true;
    void flushActions()
      .then(() => prepareReport(context))
      .then(
        draft => {
          if (live) {
            setPhase({ name: "ready", draft });
          }
        },
        (reason: unknown) => {
          if (live) {
            setPhase({ name: "failed", draft: null, problem: { title: PREPARE_FAILED, ...inlineError(reason) } });
          }
        },
      );

    return () => {
      live = false;
    };
  }, [context]);

  async function save(draft: ReportDraft): Promise<void> {
    setPhase({ name: "saving", draft });
    try {
      const saved = await saveReport(draft.id);

      // A cancelled save dialog returns to the ready sheet.
      if (saved) {
        setPhase({ name: "saved", draft, file: saved.name });
      } else {
        setPhase({ name: "ready", draft });
      }
    } catch (reason) {
      setPhase({ name: "failed", draft, problem: { title: SAVE_FAILED, ...inlineError(reason) } });
    }
  }

  return { phase, save };
}
