import { type ReactElement, useEffect, useState } from "react";
import styles from "./StatusBar.module.css";
import { BAR_LABEL, openingText } from "./statusWords";

// Work shorter than this shows nothing. A flash of status reads as a glitch.
const SHOWN_AFTER_MS = 300;

// Shared so that the empty result keeps its identity between renders.
const NONE: readonly string[] = [];

/**
 * Return the files that open now once opening has taken a moment.
 *
 * names are the files as the host reports them. The result is empty while
 * nothing opens and while the opening is still too brief to mention.
 */
export function useOpeningShown(names: readonly string[]): readonly string[] {
  const opening = names.length > 0;
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!opening) {
      setShown(false);
      return;
    }

    const timer = window.setTimeout(() => setShown(true), SHOWN_AFTER_MS);

    return () => window.clearTimeout(timer);
  }, [opening]);

  return opening && shown ? names : NONE;
}

/** Name the files that open now beside a busy indicator. */
export function OpeningActivity({ names }: { names: readonly string[] }): ReactElement | null {
  if (!names.length) {
    return null;
  }

  return (
    <span className={styles.activity} role="status" title={names.join("\n")}>
      <span className={styles.spinner} aria-hidden="true" />
      <span className={styles.activityText}>{openingText(names)}</span>
    </span>
  );
}

/** Show the opening files in the toolbar while the status bar is off. */
export function ToolbarOpening({ names }: { names: readonly string[] }): ReactElement | null {
  return <OpeningActivity names={useOpeningShown(names)} />;
}

/**
 * Show the status bar of a window without an archive in front.
 *
 * The bar shows only while files open, and it names them.
 */
export function OpeningBar({ names, framed }: { names: readonly string[]; framed: boolean }): ReactElement | null {
  const shown = useOpeningShown(names);
  if (!shown.length) {
    return null;
  }

  return (
    <footer className={styles.bar} aria-label={BAR_LABEL} data-framed={framed || undefined} data-busy="">
      <div className={styles.left}>
        <OpeningActivity names={shown} />
      </div>
    </footer>
  );
}
