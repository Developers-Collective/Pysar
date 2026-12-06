// The small toast that confirms Copy ("Copied 3 sounds") or says that a
// command found nothing to work on ("Nothing to paste"). The sound
// clipboard has no other visible state.

import { useEffect, useState } from "react";
import { CopyIcon, PasteIcon } from "../../ui/icons";
import styles from "./CopyToast.module.css";

// Must match the animation length in CopyToast.module.css.
const SHOWN_MS = 1600;

export type ToastKind = "copied" | "empty";

const listeners = new Set<(message: string, kind: ToastKind, accent: string | null) => void>();

/**
 * Show message in every mounted CopyToast. The app mounts one.
 *
 * Pass kind "empty" when the command had nothing to work on. The toast then
 * shows a muted Paste icon in place of the Copy icon.
 *
 * Pass a sound type like "SEQ" as accent to give the icon that type's colour.
 */
export function showCopyToast(message: string, kind: ToastKind = "copied", accent: string | null = null) {
  for (const listener of listeners) {
    listener(message, kind, accent);
  }
}

interface CopyNotice {
  message: string;
  kind: ToastKind;
  accent: string | null;
  key: number;
}

/**
 * The pill that shows each message passed to showCopyToast. The pill fades
 * out after 1.6 seconds.
 */
export function CopyToast() {
  const [toast, setToast] = useState<CopyNotice | null>(null);
  useEffect(() => {
    let key = 0;
    let timer = 0;
    const show = (message: string, kind: ToastKind, accent: string | null) => {
      window.clearTimeout(timer);

      // New key so a quick second copy restarts the animation.
      setToast({ message, kind, accent, key: ++key });
      timer = window.setTimeout(() => setToast(null), SHOWN_MS);
    };
    listeners.add(show);
    return () => {
      listeners.delete(show);
      window.clearTimeout(timer);
    };
  }, []);

  // Keep the live region mounted so screen readers announce new content.
  return (
    <div className={styles.region} role="status" aria-live="polite">
      {toast && (
        <span key={toast.key} className={styles.toast} data-kind={toast.kind} data-accent={toast.accent ?? undefined}>
          {toast.kind === "copied" ? <CopyIcon /> : <PasteIcon />}
          <span>{toast.message}</span>
        </span>
      )}
    </div>
  );
}
