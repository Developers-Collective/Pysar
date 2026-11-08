import { useEffect, useState } from "react";
import { CopyIcon, PasteIcon } from "../icons";
import styles from "./CopyToast.module.css";

// Confirms Copy ("Copied 3 sounds") or an empty Paste. The sound clipboard has no other
// visible state.

// Must match the animation length in CopyToast.module.css.
const SHOWN_MS = 1600;

export type ToastKind = "copied" | "empty";

const listeners = new Set<(message: string, kind: ToastKind, accent: string | null) => void>();

/** Shows the toast in every mounted CopyToast. App mounts one. */
export function showCopyToast(message: string, kind: ToastKind = "copied", accent: string | null = null) {
  for (const listener of listeners) listener(message, kind, accent);
}

export function CopyToast() {
  const [toast, setToast] = useState<{ message: string; kind: ToastKind; accent: string | null; key: number } | null>(null);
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
