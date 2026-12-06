import { type Ref, useId } from "react";
import type { PastePlan } from "../../../shared/pasting";
import { KindIcon, RetryIcon } from "../../ui/icons";
import styles from "../../ui/sheet/Sheet.module.css";
import paste from "./PasteSheet.module.css";
import { type FailedSound, retryHeading, retryKinds, retryLabel } from "./pasteRetry";

/**
 * Retry action strip for sounds that failed to paste, offering per-kind
 * conversions plus "Change options...".
 */
export function RetryPanel({
  plan,
  failed,
  stuck,
  firstRef,
  onRetry,
}: {
  plan: PastePlan;
  failed: readonly FailedSound[];
  stuck: boolean;
  firstRef: Ref<HTMLButtonElement> | undefined;
  onRetry(kind: string | null): void;
}) {
  const id = useId();
  const kinds = retryKinds(failed);

  return (
    <section className={paste.retry} aria-labelledby={id} data-stuck={stuck || undefined}>
      <p id={id} className={paste.retryHead}>
        <RetryIcon />
        {retryHeading(failed)}
      </p>
      <div className={paste.retryActions}>
        {kinds.map((each, index) => (
          <button
            key={each.kind}
            ref={index === 0 ? firstRef : undefined}
            type="button"
            data-kind={each.kind}
            data-primary={index === 0 && stuck ? "" : undefined}
            className={index === 0 && stuck ? styles.primary : styles.button}
            onClick={() => onRetry(each.kind)}
          >
            <KindIcon kind={each.kind} className={paste.retryIcon} />
            {retryLabel(plan, each.kind)}
          </button>
        ))}
        <button
          ref={kinds.length ? undefined : firstRef}
          type="button"
          data-primary={!kinds.length && stuck ? "" : undefined}
          className={!kinds.length && stuck ? styles.primary : styles.button}
          onClick={() => onRetry(null)}
        >
          Change options…
        </button>
      </div>
    </section>
  );
}
