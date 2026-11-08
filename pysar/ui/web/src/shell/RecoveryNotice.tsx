import { useEffect, useState } from "react";
import type { Recovery } from "../../shared/sidebar";
import { HistoryIcon } from "../icons";
import { versionTime } from "../sidebar/historyModel";
import { showError } from "./ArchiveErrors";
import styles from "./ArchiveErrors.module.css";

/** Unsaved work left by a run of Pysar that ended unexpectedly (pysar/ui/archives/versions.py), with Recover and Discard */
export function RecoveryNotice() {
  const [found, setFound] = useState<Recovery[]>([]);
  useEffect(() => {
    let current = true;
    void window.desktop.getRecoveries().then(recoveries => { if (current) setFound(recoveries); }, () => {});
    return () => { current = false; };
  }, []);

  const settle = (recovery: Recovery, action: () => Promise<unknown>, failed: string) => {
    setFound(shown => shown.filter(each => each.id !== recovery.id));
    void action().catch(error => showError(failed, error));
  };
  return found.map(recovery => <section key={recovery.id} className={styles.notice} data-kind="notice" aria-label="Unsaved changes">
    <HistoryIcon className={styles.icon} />
    <div className={styles.message} role="status">
      <strong>Unsaved changes to {recovery.name}</strong>
      <p>{versionTime(recovery.created)}</p>
    </div>
    <button type="button" onClick={() => settle(recovery, () => window.desktop.recover(recovery.id), "Couldn't recover the changes")}>
      Recover
    </button>
    <button type="button" onClick={() => settle(recovery, () => window.desktop.discardRecovery(recovery.id), "Couldn't discard the changes")}>
      Discard
    </button>
  </section>);
}
