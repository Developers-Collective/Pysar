import { useEffect } from "react";
import { FullscreenWindowControls } from "../shell/FullscreenWindowControls";
import { CaptionButtons, captionRoom, useCaptionLayout } from "../shell/TitleBar";
import { isMac } from "../common";
import { SettingsPanel } from "./SettingsPanel";
import styles from "./SettingsWindow.module.css";

/** The settings window's page. Changes show in the archives windows immediately. */
export function SettingsWindow() {
  const mac = isMac();
  const caption = useCaptionLayout(mac);
  const room = captionRoom(mac, caption);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) void window.desktop.closeWindow();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className={styles.window}>
      {/* No visible title bar. An invisible strip at the top drags the window and holds its
          controls. On macOS the traffic lights sit over the section list. */}
      <header className={styles.titlebar} aria-label="Title bar" data-titlebar data-window-controls style={room}>
        {mac && <FullscreenWindowControls />}
        {!mac && <CaptionButtons buttons={caption.left} side="left" />}
        {!mac && <CaptionButtons buttons={caption.right} side="right" />}
      </header>
      <main className={styles.panel}>
        <SettingsPanel />
      </main>
    </div>
  );
}
