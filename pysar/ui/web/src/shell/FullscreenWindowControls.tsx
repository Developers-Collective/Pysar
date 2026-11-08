import { useEffect, useState } from "react";
import { MAC_WINDOW_BUTTON_POSITION, type WindowState } from "../../shared/desktop";
import styles from "./FullscreenWindowControls.module.css";

export function FullscreenWindowControls() {
  const [state, setState] = useState<WindowState>({ fullscreen: false, focused: true, trafficLightGap: 6 });

  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const unsubscribe = window.desktop.onWindowStateChange((next) => {
      receivedUpdate = true;
      setState(next);
    });
    // Covers a renderer reload while the native window is fullscreen. An event arriving during
    // this request wins over the snapshot.
    void window.desktop.getWindowState().then((initial) => {
      if (active && !receivedUpdate) setState(initial);
    }).catch(console.error);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (!state.fullscreen) return null;

  return (
    <div
      className={styles.controls}
      role="group"
      aria-label="Window controls"
      data-focused={state.focused}
      style={{ left: MAC_WINDOW_BUTTON_POSITION.x, top: MAC_WINDOW_BUTTON_POSITION.y, gap: state.trafficLightGap }}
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
        title="Minimize unavailable in fullscreen"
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
