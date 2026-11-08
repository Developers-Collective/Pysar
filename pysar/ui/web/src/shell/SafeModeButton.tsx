import { useId, useState } from "react";
import styles from "./SafeModeButton.module.css";

interface SafeModeButtonProps {
  /** Switching to another archive updates the switch without animating */
  archiveId: string | null;
  safeMode: boolean;
  /** The host confirms before turning it off (Archives.set_safe_mode) */
  onSafeModeChange(enabled: boolean): void;
  disabled?: boolean;
  /** Read-only archives disable the switch */
  readOnly?: boolean;
}

type Motion = "on" | "off" | null;

const HINT = {
  on: "Safe Mode is on: what the game reads, like IDs and file paths, stays as it is. Click to turn it off.",
  off: "Safe Mode is off: what the game reads can be changed. Click to turn it on.",
};
const READ_ONLY_HINT = "This archive opens read-only for now: Pysar plays and exports its streams, but doesn't change or save it yet.";

/** The title bar's safe mode switch for the active archive. Toggling animates the shield (SafeModeButton.module.css). */
export function SafeModeButton({ archiveId, safeMode, onSafeModeChange, disabled = false, readOnly = false }: SafeModeButtonProps) {
  // React's ids (like «r1») would need escaping in url(#…)
  const gap = `safe-mode-gap-${useId().replace(/[^\w-]/g, "")}`;
  // Animate only changes within the same archive, not tab switches
  const [shown, setShown] = useState({ archiveId, safeMode });
  const [motion, setMotion] = useState<Motion>(null);
  if (shown.archiveId !== archiveId || shown.safeMode !== safeMode) {
    setShown({ archiveId, safeMode });
    setMotion(shown.archiveId === archiveId ? (safeMode ? "on" : "off") : null);
  }
  const state = safeMode ? "on" : "off";

  return (
    <div className={styles.room}>
      <button
        type="button"
        role="switch"
        aria-checked={safeMode}
        aria-label="Safe mode"
        className={styles.switch}
        data-state={state}
        data-motion={motion ?? undefined}
        disabled={disabled || readOnly}
        title={readOnly ? READ_ONLY_HINT : HINT[state]}
        onClick={() => onSafeModeChange(!safeMode)}
      >
        <span className={styles.icon} aria-hidden="true">
          <span className={styles.ripple} />
          <svg className={styles.glyph} width="18" height="18" viewBox="0 0 20 20" fill="none">
            {/* Cuts a gap in the shield where the slash crosses it */}
            <mask id={gap} maskUnits="userSpaceOnUse" x="0" y="0" width="20" height="20">
              <rect width="20" height="20" fill="#fff" />
              <path className={styles.slash} d="M3.6 3.6 16.4 16.4" pathLength={1} stroke="#000" strokeWidth="4.2" strokeLinecap="round" />
            </mask>
            <g mask={`url(#${gap})`}>
              <path className={styles.fill} d="M10 2.4 16.1 5v4.3c0 3.7-2.5 6.6-6.1 8.3-3.6-1.7-6.1-4.6-6.1-8.3V5L10 2.4Z" fill="currentColor" />
              <path d="M10 2.4 16.1 5v4.3c0 3.7-2.5 6.6-6.1 8.3-3.6-1.7-6.1-4.6-6.1-8.3V5L10 2.4Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
            </g>
            <path className={styles.check} d="m7.2 10 2 2 3.7-4.1" pathLength={1} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            <path className={styles.slash} d="M3.6 3.6 16.4 16.4" pathLength={1} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </span>
        {/* Both words are laid out at once so the width doesn't change */}
        <span className={styles.label} aria-hidden="true">
          Safe mode
          <span className={styles.words}>
            <span className={styles.on}>on</span>
            <span className={styles.off}>off</span>
          </span>
        </span>
      </button>
    </div>
  );
}
