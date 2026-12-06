import { type ReactElement, useEffect, useState } from "react";
import type { Recovery } from "../../shared/sidebar";
import { showError } from "../core/pageErrors";
import { discardRecovery, getRecoveries, recover } from "../core/workspace/archiveHost";
import styles from "../features/archiveErrors/ArchiveErrors.module.css";
import { versionTime } from "../features/history/historyModel";
import { HistoryIcon } from "../ui/icons";
import { DISCARD_RECOVERY_FAILED, RECOVER_FAILED, recoveryTitle } from "./shellWords";

/** Offer to recover or discard unsaved work after Pysar was interrupted. */
export function RecoveryNotice(): ReactElement[] {
  const [found, setFound] = useState<Recovery[]>([]);

  useEffect(() => {
    let current = true;
    void getRecoveries().then(
      recoveries => {
        if (current) {
          setFound(recoveries);
        }
      },
      () => {},
    );

    return () => {
      current = false;
    };
  }, []);

  const settle = (recovery: Recovery, action: (id: string) => Promise<unknown>, failed: string): void => {
    setFound(shown => shown.filter(each => each.id !== recovery.id));
    void action(recovery.id).catch(error => showError(failed, error));
  };

  return found.map(recovery => (
    <section key={recovery.id} className={styles.notice} data-kind="notice" aria-label="Unsaved changes">
      <HistoryIcon className={styles.icon} />
      <div className={styles.message} role="status">
        <strong>{recoveryTitle(recovery.name)}</strong>
        <p>{versionTime(recovery.created)}</p>
      </div>
      <button type="button" className={styles.button} onClick={() => settle(recovery, recover, RECOVER_FAILED)}>
        Recover
      </button>
      <button
        type="button"
        className={styles.button}
        onClick={() => settle(recovery, discardRecovery, DISCARD_RECOVERY_FAILED)}
      >
        Discard
      </button>
    </section>
  ));
}
