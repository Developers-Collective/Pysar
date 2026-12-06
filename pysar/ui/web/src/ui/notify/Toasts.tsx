// Undoable edits use a toast confirmation. Errors stay until dismissed, as
// required by DECISIONS.md.

import { type ReactElement, useEffect, useRef, useState } from "react";
import { noteAction } from "../../core/actionTrail";
import { canReport, reportProblem } from "../../core/problemReports";
import { inlineError } from "./errorModel";
import styles from "./Toasts.module.css";

/** A transient confirmation or a persistent error with optional actions. */
export interface Toast {
  /** One sentence with IDs written as #117. */
  text: string;

  /** Shows an Undo button. Runs once, then the toast closes. */
  undo?: () => void;

  /** A second button, like "Show". */
  action?: { label: string; run: () => void };

  /** Errors stay until dismissed. Everything else fades after a few seconds. */
  error?: boolean;

  /**
   * More than the one sentence says, behind the Details button: an error's
   * technical text for bug reports, or what an import changed to fit. A
   * toast with its Details open stays until it's dismissed.
   */
  details?: string;
}

// Six seconds gives the user time to reach Undo.
const SHOWN_MS = 6000;

const listeners = new Set<(toast: Toast) => void>();

/** Show a toast, replacing the one already visible. */
export function showToast(toast: Toast): void {
  if (toast.error) {
    noteAction("error", toast.text);
  }

  for (const listener of listeners) {
    listener(toast);
  }
}

/** Keep a thrown error or host error result visible with its Details. */
export function errorToast(reason: unknown): Toast {
  const { message, details } = inlineError(reason);

  return { text: message, error: true, details };
}

interface ShownToast extends Toast {
  key: number;
}

interface ToastState {
  shown: ShownToast | null;
  detailsOpen: boolean;
  close(): void;
  toggleDetails(): void;
}

function useToast(): ToastState {
  const [shown, setShown] = useState<ShownToast | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const timer = useRef(0);

  // One subscription owns the replacement timer. Replacing a toast also
  // closes Details so the new report starts at its short message.
  useEffect(() => {
    let key = 0;
    const show = (toast: Toast): void => {
      window.clearTimeout(timer.current);
      setShown({ ...toast, key: ++key });
      setDetailsOpen(false);
      if (!toast.error) {
        timer.current = window.setTimeout(() => setShown(null), SHOWN_MS);
      }
    };

    listeners.add(show);

    return () => {
      listeners.delete(show);
      window.clearTimeout(timer.current);
    };
  }, []);

  return {
    shown,
    detailsOpen,
    close: () => setShown(null),
    toggleDetails: () => {
      // Whoever opens the Details reads them. The toast stays for that.
      window.clearTimeout(timer.current);
      setDetailsOpen(open => !open);
    },
  };
}

/**
 * Announce the latest edit or error without moving keyboard focus. An error
 * that comes with technical details also offers Report in windows that make
 * reports.
 */
export function Toasts(): ReactElement {
  const { shown, detailsOpen, close, toggleDetails } = useToast();

  // The live region stays mounted so screen readers announce new toasts.
  return (
    <div className={styles.region} role="status" aria-live="polite">
      {shown && (
        <ToastCard
          key={shown.key}
          toast={shown}
          detailsOpen={detailsOpen}
          onClose={close}
          onToggleDetails={toggleDetails}
        />
      )}
    </div>
  );
}

interface ToastCardProps {
  toast: Toast;
  detailsOpen: boolean;
  onClose(): void;
  onToggleDetails(): void;
}

function ToastCard({ toast, detailsOpen, onClose, onToggleDetails }: ToastCardProps): ReactElement {
  const offerReport = Boolean(toast.error && toast.details) && canReport();

  const undo = (): void => {
    toast.undo?.();
    onClose();
  };

  const report = (): void => {
    reportProblem({ error: { text: toast.text, details: toast.details } });
    onClose();
  };

  const runAction = (): void => {
    toast.action?.run();
    onClose();
  };

  return (
    <div className={styles.toast} data-error={toast.error || undefined}>
      <span className={styles.text}>{toast.text}</span>
      {toast.undo && (
        <button type="button" className={styles.button} onClick={undo}>
          Undo
        </button>
      )}
      {toast.details && (
        <button type="button" className={styles.button} aria-expanded={detailsOpen} onClick={onToggleDetails}>
          Details
        </button>
      )}
      {offerReport && (
        <button type="button" className={styles.button} onClick={report}>
          Report…
        </button>
      )}
      {toast.action && (
        <button type="button" className={styles.button} onClick={runAction}>
          {toast.action.label}
        </button>
      )}
      <button type="button" className={styles.close} aria-label="Dismiss" onClick={onClose}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {toast.details && detailsOpen && <pre className={styles.details}>{toast.details}</pre>}
    </div>
  );
}
