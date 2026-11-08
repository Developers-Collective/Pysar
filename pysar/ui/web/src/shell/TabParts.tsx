import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { PopOutIcon } from "../icons";
import { PlatformBadge, badgeFamily } from "./PlatformBadge";
import { GameIcon } from "./GameIcon";
import { labelPart } from "./archiveLabel";
import type { StripTab } from "./tabStrip";
import styles from "./ArchiveTabs.module.css";

/** A tab's name (archiveLabel.ts). The qualifier stays visible when the rest gets truncated. */
export function TabLabel({ tab }: { tab: StripTab }) {
  const part = labelPart(tab);
  const name = useRef<HTMLSpanElement>(null);
  // How far the name overflows. A hovered or focused tab slides it to its end and back, like the player's title.
  const [distance, setDistance] = useState(0);
  useLayoutEffect(() => {
    const element = name.current!;
    const measure = () => setDistance(Math.max(0, element.scrollWidth - element.clientWidth));
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [tab.title, part]);
  return <span className={styles.label}>
    <span ref={name} className={styles.name} data-overflow={distance > 1 || undefined}
      style={{ "--slide-distance": `${-distance}px`, "--slide-duration": `${Math.max(4, distance / 26 + 2)}s` } as CSSProperties}>
      <span>{tab.title}{part && <span className={styles.inner}> / {part}</span>}</span>
    </span>
    {tab.qualifier && <span className={styles.qualifier}> — {tab.qualifier}</span>}
  </span>;
}

/** Inline rename field. Enter or blur commits and Escape cancels. Pointer events don't reach the tab. */
export function RenameField({ initial, label, onDone }: { initial: string; label: string; onDone(typed: string | null, refocus: boolean): void }) {
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);
  const finish = (typed: string | null, refocus: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(typed, refocus);
  };
  const keep = (event: { stopPropagation(): void }) => event.stopPropagation();
  return <input ref={input} className={styles.rename} type="text" defaultValue={initial} aria-label={label} maxLength={120}
    spellCheck={false} autoComplete="off"
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); finish(event.currentTarget.value, true); }
      else if (event.key === "Escape") { event.preventDefault(); finish(null, true); }
    }}
    onBlur={(event) => finish(event.currentTarget.value, false)}
    onPointerDown={keep} onClick={keep} onAuxClick={keep} onContextMenu={keep} />;
}

/** The tab drawn under the pointer when dragged off the strip. several is whether the strip has other tabs. */
export function TabGhost({ tab, ghost, several }: { tab: StripTab; ghost: { x: number; y: number; width: number }; several: boolean }) {
  return <div className={styles.ghost} style={{ left: ghost.x, top: ghost.y, width: ghost.width }} aria-hidden="true">
    <span className={styles.ghostTab}>
      <PlatformBadge platform={tab.platform} family={badgeFamily(tab)} />
      <GameIcon game={tab.game} />
      <TabLabel tab={tab} />
    </span>
    <span className={styles.ghostHint}>
      <PopOutIcon width="12" height="12" />
      {several ? "Opens in a new window" : "Drop on another window's tabs"}
    </span>
  </div>;
}
