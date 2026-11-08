import { useEffect, useState } from "react";
import type { ArchiveError } from "../../shared/archives";
import { errorMessage } from "../common";
import { LargeWarningIcon, NoticeIcon } from "../icons";
import styles from "./ArchiveErrors.module.css";

// Show only the latest few so a batch of failed opens doesn't fill the workspace
const SHOWN = 3;

const pageErrors = new Set<(error: ArchiveError) => void>();
// Module-level so a StrictMode remount doesn't reuse keys
let nextKey = 0;

/** Shows a page-side error, like a failed host call, alongside the host's own reports */
export function showError(title: string, reason: unknown) {
  for (const listener of pageErrors) listener({ title, message: errorMessage(reason) });
}

/** Shows a page-side notice, like where an export went */
export function showNotice(title: string, message = "") {
  for (const listener of pageErrors) listener({ title, message, kind: "notice" });
}

/** Archive errors until dismissed. Notices and warnings (ArchiveError.kind) show more quietly. */
export function ArchiveErrors() {
  const [errors, setErrors] = useState<(ArchiveError & { key: number })[]>([]);
  useEffect(() => {
    const show = (error: ArchiveError) => setErrors(shown => [...shown, { ...error, key: nextKey++ }].slice(-SHOWN));
    pageErrors.add(show);
    const stopListening = window.desktop.onArchiveError(show);
    return () => {
      pageErrors.delete(show);
      stopListening();
    };
  }, []);

  return errors.map(error => <section key={error.key} className={styles.notice} data-kind={error.kind ?? "error"} aria-label={error.title}>
    {error.kind === "notice" ? <NoticeIcon className={styles.icon} /> : <LargeWarningIcon className={styles.icon} />}
    <div className={styles.message} role={error.kind === "notice" || error.kind === "warning" ? "status" : "alert"}><strong>{error.title}</strong>{error.message && <p>{error.message}</p>}</div>
    <button type="button" onClick={() => setErrors(shown => shown.filter(other => other.key !== error.key))}>Dismiss</button>
  </section>);
}
