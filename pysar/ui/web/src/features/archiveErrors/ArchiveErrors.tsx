import { type ReactElement, useEffect, useRef, useState } from "react";
import type { ArchiveError } from "../../../shared/archives";
import type { RepairTarget } from "../../../shared/repairs";
import { noteAction } from "../../core/actionTrail";
import { errorMessage } from "../../core/common";
import { host } from "../../core/hostBridge";
import { onPageError, publishPageError } from "../../core/pageErrors";
import { canReport, reportProblem } from "../../core/problemReports";
import { onArchiveError } from "../../core/workspace/archiveHost";
import { LargeWarningIcon, NoticeIcon } from "../../ui/icons";
import { ErrorDetails } from "../../ui/notify/ErrorDetails";
import { tryRepair } from "../repairing/repairRequests";
import styles from "./ArchiveErrors.module.css";
import {
  firstHearing,
  isRepairing,
  repairButton,
  repairFailed,
  repairing,
  type ShownError,
  withError,
} from "./archiveErrorModel";

// Module-level so that a StrictMode remount doesn't reuse keys.
let nextKey = 0;

/**
 * Show the errors of archives that failed to open and the page's own errors
 * until the user dismisses them.
 *
 * Notices and warnings show more quietly than errors. An archive that failed
 * to open because it's damaged offers Try to repair. When the repair reads
 * nothing usable, the error says why.
 *
 * The list also shows the errors that the host queued before the page
 * listened. Files opened from the command line can fail that early.
 */
export function ArchiveErrors(): ReactElement[] {
  const [errors, setErrors] = useState<ShownError[]>([]);
  const heard = useRef(new Set<string>());

  useEffect(() => {
    const show = (error: ArchiveError): void => {
      if (!firstHearing(heard.current, error)) {
        return;
      }

      noteAction("error", `${error.title}: ${error.message}`);
      const key = nextKey++;
      setErrors(shown => withError(shown, error, key));
    };

    const stopPageErrors = onPageError(show);
    const stopArchiveErrors = onArchiveError(show);

    // Errors that the host queued before the page listened go out as page
    // errors to whichever list is mounted by then. The host hands them out
    // only once, and StrictMode mounts this list twice.
    void host<ArchiveError[]>("takeArchiveErrors").then(
      missed => {
        for (const error of missed) {
          publishPageError(error);
        }
      },
      () => {},
    );

    return () => {
      stopPageErrors();
      stopArchiveErrors();
    };
  }, []);

  const dismiss = (key: number): void => {
    setErrors(shown => shown.filter(other => other.key !== key));
  };

  const change = (key: number, update: (error: ShownError) => ShownError): void => {
    setErrors(shown => shown.map(other => (other.key === key ? update(other) : other)));
  };

  const repair = (key: number, target: RepairTarget): void => {
    change(key, error => repairing(error, target));

    void tryRepair(target).then(
      failed => {
        if (failed === null) {
          dismiss(key);
          return;
        }

        change(key, error => repairFailed(error, target, failed.error, failed.details));
      },
      (reason: unknown) => {
        change(key, error => repairFailed(error, target, errorMessage(reason)));
      },
    );
  };

  return errors.map(error => (
    <ErrorNotice
      key={error.key}
      error={error}
      onRepair={target => repair(error.key, target)}
      onDismiss={() => dismiss(error.key)}
    />
  ));
}

interface ErrorNoticeProps {
  error: ShownError;
  onRepair(target: RepairTarget): void;
  onDismiss(): void;
}

function ErrorNotice({ error, onRepair, onDismiss }: ErrorNoticeProps): ReactElement {
  const kind = error.kind ?? "error";
  const quiet = kind === "notice" || kind === "warning";
  const repairs = error.repairs ?? [];
  const reportable = Boolean(error.details) && kind !== "notice" && canReport();

  return (
    <section className={styles.notice} data-kind={kind} aria-label={error.title}>
      {kind === "notice" ? <NoticeIcon className={styles.icon} /> : <LargeWarningIcon className={styles.icon} />}
      <div className={styles.message} role={quiet ? "status" : "alert"}>
        <strong>{error.title}</strong>
        {error.message && <p>{error.message}</p>}
        <ErrorDetails details={error.details} />
      </div>
      {repairs.map(target => {
        const busy = isRepairing(error, target);
        const label = busy ? "Reading…" : repairButton(target, repairs);

        return (
          <button
            key={`${target.path}/${target.inner ?? ""}`}
            type="button"
            className={styles.button}
            disabled={error.repairing !== undefined}
            aria-busy={busy || undefined}
            onClick={() => onRepair(target)}
          >
            {label}
          </button>
        );
      })}
      {reportable ? (
        <button type="button" className={styles.button} onClick={() => report(error)}>
          Report…
        </button>
      ) : null}
      <button type="button" className={styles.button} onClick={onDismiss}>
        Dismiss
      </button>
    </section>
  );
}

/** Open a problem report about an error, with its technical details. */
function report(error: ShownError): void {
  const text = error.message ? `${error.title}. ${error.message}` : error.title;
  reportProblem({ error: { text, details: error.details ?? undefined } });
}
