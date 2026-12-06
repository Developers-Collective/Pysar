import { type CSSProperties, type ReactElement, useEffect, useState } from "react";
import { MAC_WINDOW_BUTTON_POSITION, type WindowState } from "../../shared/desktop";
import styles from "./FullscreenWindowControls.module.css";
import { MINIMIZE_FULLSCREEN_HINT } from "./shellWords";

// The native default gap is 6 px until the host supplies its measurement.
const INITIAL_STATE: WindowState = { fullscreen: false, focused: true, trafficLightGap: 6 };

/** Follow native window changes without letting an old snapshot win. */
function useWindowState(): WindowState {
  const [state, setState] = useState<WindowState>(INITIAL_STATE);

  // Keep the controls aligned with native focus and fullscreen changes.
  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const unsubscribe = window.desktop.onWindowStateChange(next => {
      receivedUpdate = true;
      setState(next);
    });

    // Restore fullscreen state after a renderer reload. An event arriving
    // during this request wins over the snapshot.
    void window.desktop
      .getWindowState()
      .then(initial => {
        if (active && !receivedUpdate) {
          setState(initial);
        }
      })
      .catch(console.error);

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return state;
}

/** Replace native macOS window buttons while the window is fullscreen. */
export function FullscreenWindowControls(): ReactElement | null {
  const state = useWindowState();
  if (!state.fullscreen) {
    return null;
  }

  const place: CSSProperties = {
    left: MAC_WINDOW_BUTTON_POSITION.x,
    top: MAC_WINDOW_BUTTON_POSITION.y,
    gap: state.trafficLightGap,
  };

  return (
    <div
      className={styles.controls}
      role="group"
      aria-label="Window controls"
      data-focused={state.focused}
      style={place}
    >
      <button
        type="button"
        className={`${styles.button} ${styles.close}`}
        aria-label="Close window"
        title="Close window"
        onClick={() => void window.desktop.closeWindow()}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d="m4.5 4.5 5 5m0-5-5 5" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
      <button
        type="button"
        className={styles.button}
        aria-label="Minimize window"
        title={MINIMIZE_FULLSCREEN_HINT}
        disabled
      />
      <button
        type="button"
        className={`${styles.button} ${styles.fullscreen}`}
        aria-label="Exit fullscreen"
        title="Exit fullscreen"
        onClick={() => void window.desktop.leaveFullScreen()}
      >
        <svg viewBox="0 0 14 14" aria-hidden="true">
          <path d="M3 7h4V3Zm8 0H7v4Z" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}
