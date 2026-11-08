import { useId, type Ref } from "react";
import type { PastePlan } from "../../shared/pasting";
import { KindIcon, RetryIcon } from "../icons";
import { retryHeading, retryKinds, retryLabel, type FailedSound } from "./pasteRetry";
import styles from "./PasteSheet.module.css";

/** Retry buttons for failed sounds: one per type in retryKinds order, then Change Options….
    With stuck (nothing went in) the first button gets firstRef so Return presses it. */
export function RetryPanel({ plan, failed, stuck, firstRef, onRetry }: {
  plan: PastePlan;
  failed: readonly FailedSound[];
  stuck: boolean;
  firstRef: Ref<HTMLButtonElement> | undefined;
  onRetry(kind: string | null): void;
}) {
  const id = useId();
  const kinds = retryKinds(failed);
  return (
    <section className={styles.retry} aria-labelledby={id} data-stuck={stuck || undefined}>
      <p id={id} className={styles.retryHead}><RetryIcon />{retryHeading(failed)}</p>
      <div className={styles.retryActions}>
        {kinds.map((each, index) => (
          <button key={each.kind} ref={index === 0 ? firstRef : undefined} type="button" data-kind={each.kind}
            className={index === 0 && stuck ? styles.primary : styles.button} onClick={() => onRetry(each.kind)}>
            <KindIcon kind={each.kind} className={styles.retryIcon} />{retryLabel(plan, each.kind)}
          </button>
        ))}
        <button ref={kinds.length ? undefined : firstRef} type="button" className={!kinds.length && stuck ? styles.primary : styles.button}
          onClick={() => onRetry(null)}>Change options…</button>
      </div>
    </section>
  );
}
