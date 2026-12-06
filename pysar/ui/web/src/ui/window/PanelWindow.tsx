import { type ReactElement, type ReactNode, type Ref, useEffect } from "react";
import { isMac } from "../../core/common";
import { CaptionButtons, useCaptionLayout } from "../caption/CaptionButtons";
import { FullscreenWindowControls } from "../FullscreenWindowControls";
import styles from "./PanelWindow.module.css";

/** What the settings and help windows show in their shared frame. */
export interface PanelWindowProps {
  /** Names the sidebar's navigation for screen readers, like "Help pages". */
  navLabel: string;
  nav: ReactNode;

  /** Names the page in the island for screen readers. */
  label?: string;

  /** Content of the bar along the island's top, like the page's title. */
  bar: ReactNode;
  children: ReactNode;

  /** Receives the island's body, the element that the page scrolls in. */
  bodyRef?: Ref<HTMLDivElement>;

  /** Content over the island that stays put while its body scrolls. */
  overlay?: ReactNode;
}

/**
 * The frame of the settings and help windows, built like the main window.
 *
 * The theme's chrome fills the window. Its top strip is the title bar with
 * the window controls. The sidebar sits on the chrome beside a rounded island
 * that holds the page: a bar along its top over a body that scrolls. Sidebar
 * rows compose .list and .item of PanelWindow.module.css.
 *
 * Escape closes the window. A control that handles Escape itself calls
 * preventDefault and keeps the window open.
 */
export function PanelWindow(props: PanelWindowProps): ReactElement {
  const { navLabel, nav, label, bar, children, bodyRef, overlay } = props;
  const mac = isMac();
  const caption = useCaptionLayout(mac);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === "Escape" && !event.defaultPrevented) {
        void window.desktop.closeWindow();
      }
    }

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className={styles.window}>
      <header className={styles.titlebar} aria-label="Title bar" data-titlebar data-window-controls>
        {mac && <FullscreenWindowControls />}
        {!mac && <CaptionButtons buttons={caption.left} side="left" />}
        {!mac && <CaptionButtons buttons={caption.right} side="right" />}
      </header>
      <nav className={styles.rail} aria-label={navLabel}>
        {nav}
      </nav>
      <section className={styles.island} aria-label={label}>
        <div className={styles.bar}>{bar}</div>
        <div ref={bodyRef} className={styles.body}>
          {children}
        </div>
        {overlay}
      </section>
    </div>
  );
}
