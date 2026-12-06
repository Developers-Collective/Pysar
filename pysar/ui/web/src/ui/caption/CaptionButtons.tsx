import { type CSSProperties, type ReactElement, useEffect, useState } from "react";
import type { CaptionButton, WindowChrome } from "../../../shared/desktop";
import styles from "./CaptionButtons.module.css";

/** The caption buttons on each side of the title bar, in display order. */
export type CaptionLayout = NonNullable<WindowChrome["captionButtons"]>;

// Windows always has all three on the right. Linux desktops choose their own
// and the shell reports them. GNOME shows only close and elementary puts it on
// the left.
const DEFAULT_CAPTION: CaptionLayout = {
  left: [],
  right: ["minimize", "maximize", "close"],
};

const CAPTION_LABELS: Record<CaptionButton, string> = {
  minimize: "Minimize",
  maximize: "Maximize",
  close: "Close",
};

/** Follow the host's caption layout and control visibility. */
export function useCaptionLayout(mac: boolean): CaptionLayout {
  const [layout, setLayout] = useState(DEFAULT_CAPTION);

  useEffect(() => {
    if (mac) {
      return;
    }

    let active = true;
    void window.desktop
      .getWindowChrome()
      .then(chrome => {
        if (active && chrome.captionButtons) {
          setLayout(chrome.captionButtons);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [mac]);

  return layout;
}

/**
 * Return the width in CSS px of a group of count caption buttons. Windows
 * buttons are 46px wide and touch. Linux buttons are 24px circles 10px apart
 * with 10px padding.
 */
function captionWidth(count: number): number {
  if (count === 0) {
    return 0;
  }

  if (window.desktop.platform === "win32") {
    return count * 46;
  }

  return count * 24 + (count - 1) * 10 + 20;
}

/**
 * Return CSS variables that keep title bar content clear of the caption
 * buttons. Use them only with custom chrome.
 */
export function captionRoom(mac: boolean, caption: CaptionLayout): CSSProperties {
  const left = mac ? 0 : captionWidth(caption.left.length);
  const right = mac ? 0 : captionWidth(caption.right.length);

  return { "--caption-left-room": `${left}px`, "--caption-right-room": `${right}px` } as CSSProperties;
}

interface CaptionButtonsProps {
  buttons: CaptionButton[];
  side: "left" | "right";
}

/** Render the window controls in the platform's requested order. */
export function CaptionButtons({ buttons, side }: CaptionButtonsProps): ReactElement | null {
  if (buttons.length === 0) {
    return null;
  }

  const sideClass = side === "left" ? styles.captionLeft : styles.captionRight;

  return (
    <div className={`${styles.caption} ${sideClass}`}>
      {buttons.map(name => (
        <button
          key={name}
          type="button"
          data-caption={name}
          aria-label={CAPTION_LABELS[name]}
          title={CAPTION_LABELS[name]}
        >
          <CaptionIcon name={name} />
        </button>
      ))}
    </div>
  );
}

/**
 * Draw a GTK-style symbolic caption icon. On Windows the shell paints native
 * buttons over it.
 */
function CaptionIcon({ name }: { name: CaptionButton }): ReactElement {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {name === "minimize" && <path d="M4 11.5h8" />}
      {name === "maximize" && <path className={styles.maximizeIcon} d="M4.5 4.5h7v7h-7z" />}
      {name === "maximize" && <path className={styles.restoreIcon} d="M6.5 4.5h5v5M4.5 6.5h5v5h-5z" />}
      {name === "close" && <path d="m4.5 4.5 7 7m0-7-7 7" />}
    </svg>
  );
}
