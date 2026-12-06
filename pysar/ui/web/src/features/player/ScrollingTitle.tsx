import { type CSSProperties, type HTMLAttributes, useLayoutEffect, useRef, useState } from "react";
import styles from "./PlayerBar.module.css";

interface ScrollingTitleProps {
  text: string;

  /** A path that follows the text in monospace, like a missing file's path. */
  path?: string;

  /** Whether the text is an error that screen readers announce. */
  alert?: boolean;

  /** The tooltip. Leave it out to show the text and the path. */
  title?: string;

  /** Make the text a button, like Show in list. */
  onActivate?(): void;

  /** What the button does. The tooltip shows it below the title. */
  hint?: string;
}

/**
 * The player's title. It scrolls to its end and back when it overflows, and
 * its tooltip shows it in full.
 */
export function ScrollingTitle({
  text,
  path,
  alert = false,
  title = path ? `${text} ${path}` : text,
  onActivate,
  hint,
}: ScrollingTitleProps) {
  const viewport = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);

  // Measure how far the text overflows whenever the text or the bar resizes.
  useLayoutEffect(() => {
    const box = viewport.current;
    const inner = label.current;
    if (!box || !inner) {
      return;
    }

    const measure = () => setDistance(Math.max(0, inner.scrollWidth - box.clientWidth));
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(inner);
    measure();
    return () => observer.disconnect();
  }, [text, path]);

  const tooltip = hint ? `${title}\n${hint}` : title;
  const action = onActivate ? buttonProps(tooltip, onActivate) : {};

  // The scroll lasts 2 s plus 1 s per 26 px of overflow, and 4 s at least.
  const scroll = {
    "--title-distance": `${-distance}px`,
    "--title-duration": `${Math.max(4, distance / 26 + 2)}s`,
  } as CSSProperties;

  // A pressable title opts out of gui_lib's window drag over its whole width.
  // The text moves while it scrolls, so excluding only the text wouldn't be
  // enough.
  return (
    <span
      ref={viewport}
      className={styles.name}
      title={title}
      role={alert ? "alert" : undefined}
      data-overflow={distance > 1}
      data-no-drag={onActivate ? "" : undefined}
      style={scroll}
    >
      <span ref={label} key={`${text}\n${path ?? ""}`} {...action}>
        {text}
        {path && <span className={styles.path}>{path}</span>}
      </span>
    </span>
  );
}

/** Return the props that make the title's text a button with the tooltip. */
function buttonProps(title: string, onActivate: () => void): HTMLAttributes<HTMLSpanElement> {
  return {
    role: "button",
    tabIndex: 0,
    title,
    className: styles.reveal,
    onClick: onActivate,
    onKeyDown: event => {
      if (event.key !== "Enter" && event.key !== " ") {
        return;
      }

      event.preventDefault();
      if (!event.repeat) {
        onActivate();
      }
    },
  };
}
