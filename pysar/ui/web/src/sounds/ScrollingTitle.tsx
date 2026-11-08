import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import styles from "./PlayerBar.module.css";

/** The player's title. Scrolls to its end and back when it overflows. With onActivate the text
    is a button (Show in list) and hint is its tooltip. */
export function ScrollingTitle({ text, alert = false, title = text, onActivate, hint }: {
  text: string; alert?: boolean; title?: string; onActivate?(): void; hint?: string;
}) {
  const viewport = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setDistance(Math.max(0, (label.current?.scrollWidth ?? 0) - (viewport.current?.clientWidth ?? 0)));
    const observer = new ResizeObserver(measure);
    observer.observe(viewport.current!);
    observer.observe(label.current!);
    measure();
    return () => observer.disconnect();
  }, [text]);
  const action = onActivate ? {
    role: "button", tabIndex: 0, title: hint, className: styles.reveal,
    onClick: onActivate,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      if (!event.repeat) onActivate();
    },
  } : {};
  // A pressable title opts out of gui_lib's window drag over its whole width. The text moves
  // while it scrolls, so excluding only the text wouldn't be enough.
  return <span ref={viewport} className={styles.name} title={title} role={alert ? "alert" : undefined} data-overflow={distance > 1}
    data-no-drag={onActivate ? "" : undefined}
    style={{ "--title-distance": `${-distance}px`, "--title-duration": `${Math.max(4, distance / 26 + 2)}s` } as CSSProperties}>
    <span ref={label} key={text} {...action}>{text}</span>
  </span>;
}
