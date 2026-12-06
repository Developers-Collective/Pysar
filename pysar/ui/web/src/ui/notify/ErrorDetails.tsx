// Inline errors keep the host's technical text behind a Details disclosure.
// Only the short message belongs in the surrounding view.

import { type ReactElement, useCallback, useState } from "react";
import styles from "./ErrorDetails.module.css";
import { type InlineError, inlineError } from "./errorModel";

export { type InlineError, inlineError } from "./errorModel";

/** Store an inline error. An empty message or null clears it. */
export function useInlineError(): [InlineError | null, (reason: unknown) => void] {
  const [shown, setShown] = useState<InlineError | null>(null);
  const fail = useCallback((reason: unknown): void => {
    setShown(reason === "" || reason === null ? null : inlineError(reason));
  }, []);

  return [shown, fail];
}

interface ErrorDetailsProps {
  details: string | null | undefined;
  className?: string;
}

/** Show technical error text behind a Details disclosure, if there is any. */
export function ErrorDetails({ details, className }: ErrorDetailsProps): ReactElement | null {
  if (!details) {
    return null;
  }

  const detailsClass = className ? `${styles.details} ${className}` : styles.details;

  return (
    <details className={detailsClass}>
      <summary>Details</summary>
      <pre>{details}</pre>
    </details>
  );
}
