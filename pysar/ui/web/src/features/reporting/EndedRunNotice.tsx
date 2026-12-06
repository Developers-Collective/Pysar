import { type ReactElement, useEffect, useState } from "react";
import { LargeWarningIcon } from "../../ui/icons";
import styles from "../archiveErrors/ArchiveErrors.module.css";
import { dismissEndedRun, type EndedRun, endedRun } from "./reportHost";
import { openReport } from "./reportRequests";
import { endedTitle } from "./reportWords";

/**
 * Offer a report after the last run crashed or stopped responding.
 *
 * The notice comes back at each start until the user reports or dismisses it.
 */
export function EndedRunNotice(): ReactElement | null {
  const [ended, setEnded] = useState<EndedRun | null>(null);

  useEffect(() => {
    let live = true;
    void endedRun().then(
      found => {
        if (live) {
          setEnded(found);
        }
      },
      () => {},
    );

    return () => {
      live = false;
    };
  }, []);

  if (!ended) {
    return null;
  }

  const title = endedTitle(ended.kind);

  const report = (): void => {
    setEnded(null);
    openReport({ ended: true });
  };

  const dismiss = (): void => {
    setEnded(null);
    void dismissEndedRun().catch(() => {});
  };

  return (
    <section className={styles.notice} data-kind="warning" aria-label={title}>
      <LargeWarningIcon className={styles.icon} />
      <div className={styles.message} role="status">
        <strong>{title}</strong>
      </div>
      <button type="button" className={styles.button} onClick={report}>
        Report…
      </button>
      <button type="button" className={styles.button} onClick={dismiss}>
        Dismiss
      </button>
    </section>
  );
}
