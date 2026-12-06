import { type ReactPortal, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import styles from "./SidebarNav.module.css";

// Delay in ms before showing a tooltip after the first pointer entry.
const TOOLTIP_DELAY = 350;

interface TooltipPosition {
  x: number;
  y: number;
  name: string;
  detail: string | undefined;
}

/** A body-mounted tooltip and the pointer or focus events that reveal it. */
export interface NavTooltip {
  hide(): void;
  hover(target: HTMLElement, name: string, detail: string | undefined): void;
  focus(target: HTMLElement, name: string, detail: string | undefined): void;
  element: ReactPortal | null;
}

/**
 * Show tooltips after a hover delay or immediately on keyboard focus.
 *
 * Pass enabled while navigation labels are hidden. The tooltip is mounted on
 * the body so it appears above the rest of the window.
 */
export function useTooltip(enabled: boolean): NavTooltip {
  const [tip, setTip] = useState<TooltipPosition | null>(null);
  const timer = useRef(0);

  const hide = useCallback((): void => {
    window.clearTimeout(timer.current);
    setTip(null);
  }, []);

  useEffect(() => {
    if (!enabled) {
      hide();
    }
  }, [enabled, hide]);

  useEffect(() => {
    return () => window.clearTimeout(timer.current);
  }, []);

  function place(target: HTMLElement, name: string, detail: string | undefined): void {
    const bounds = target.getBoundingClientRect();
    setTip({ x: bounds.right + 8, y: bounds.top + bounds.height / 2, name, detail });
  }

  let element: ReactPortal | null = null;
  if (tip) {
    const tooltip = (
      <div className={styles.tooltip} style={{ left: tip.x, top: tip.y }} aria-hidden="true">
        <span>{tip.name}</span>
        {tip.detail && <span className={styles.tooltipDetail}>{tip.detail}</span>}
      </div>
    );
    element = createPortal(tooltip, document.body);
  }

  return {
    hide,
    hover(target: HTMLElement, name: string, detail: string | undefined): void {
      if (!enabled) {
        return;
      }

      window.clearTimeout(timer.current);

      // Moving between icons skips the delay.
      if (tip) {
        place(target, name, detail);
      } else {
        timer.current = window.setTimeout(() => place(target, name, detail), TOOLTIP_DELAY);
      }
    },
    focus(target: HTMLElement, name: string, detail: string | undefined): void {
      if (enabled && target.matches(":focus-visible")) {
        place(target, name, detail);
      }
    },
    element,
  };
}
