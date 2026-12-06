// The paste sheet's drop target: a tile with the target platform's glyph and
// the archive name below. The tile's edge reacts when the stack of dragged
// sounds comes near. While pasting, the edge fills with progress. A check with
// sparks shows when the paste is done.

import type { CSSProperties, RefObject } from "react";
import { PlatformIcon, SlashCircleIcon, WarningIcon } from "../../ui/icons";
import styles from "./DropWell.module.css";
import type { Proximity } from "./stackMagnet";

/**
 * idle: the paste can't start with the current choices. blocked: no choice
 * lets anything be pasted.
 */
export type WellStatus = "planning" | "ready" | "idle" | "blocked" | "running" | "done" | "failed";

interface DropProgress {
  fraction: number;
  label: string;
  current: string | null;
}

interface DropWellProps {
  /** Null while unknown. */
  platform: string | null;
  title: string;
  status: WellStatus;
  proximity: Proximity;

  /** Set while pasting (progressShown). */
  progress: DropProgress | null;
  tileRef: RefObject<HTMLDivElement | null>;
}

// The edge's path, in a 120-unit viewBox over the tile's border box. The path
// is inset to the middle of a 3-unit stroke. Its corner radius is a quarter of
// the size, like the tile's. It starts at the top middle and runs clockwise,
// so progress fills from there.
const SIZE = 120;
const INSET = 1.5;
const RADIUS = SIZE / 4 - INSET;
const EDGE = (() => {
  const [near, far, start, end] = [INSET, SIZE - INSET, INSET + RADIUS, SIZE - INSET - RADIUS];
  const arc = (x: number, y: number) => `A${RADIUS} ${RADIUS} 0 0 1 ${x} ${y}`;
  return (
    "M" +
    SIZE / 2 +
    " " +
    near +
    "H" +
    end +
    arc(far, start) +
    "V" +
    end +
    arc(end, far) +
    "H" +
    start +
    arc(near, end) +
    "V" +
    start +
    arc(start, near) +
    "Z"
  );
})();

// The path is 419.07 units long. DropWell.module.css depends on that for its
// dash pattern. Sparks fly up and sideways only to stay clear of the name.
// Angles are in degrees: 0 points right and 90 points down.
const SPARKS = Array.from({ length: 14 }, (_, index) => ({
  angle: 150 + index * (240 / 13),
  reach: index % 3 === 0 ? 84 : index % 3 === 1 ? 70 : 77,
}));

/** Show whether the destination can accept the dragged sounds. */
export function DropWell({ platform, title, status, proximity, progress, tileRef }: DropWellProps) {
  const fraction = status === "done" ? 1 : status === "running" ? (progress?.fraction ?? 0) : 0;

  // Show a spinner instead of an empty edge until the first progress report.
  const waiting = status === "running" && fraction === 0 && !progress?.current;
  return (
    <div
      className={styles.well}
      data-platform={platform ?? undefined}
      data-status={status}
      data-proximity={proximity}
      data-waiting={waiting || undefined}
    >
      <div ref={tileRef} className={styles.tile}>
        <svg className={styles.edge} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <path className={styles.ants} d={EDGE} />
          <path className={styles.track} d={EDGE} />
          <path className={styles.spinner} d={EDGE} pathLength={1} />
          <path className={styles.progress} d={EDGE} pathLength={1} style={{ strokeDashoffset: 1 - fraction }} />
        </svg>
        <span className={styles.glyph}>
          <PlatformIcon platform={platform ?? ""} />
        </span>
        {status === "running" && progress && (
          <span className={styles.count} role="status">
            <strong>{progress.label}</strong>
            {progress.current && <small title={progress.current}>{progress.current}</small>}
          </span>
        )}
        {status === "done" && (
          <>
            <span className={styles.shock} />
            <svg className={styles.check} viewBox="0 0 48 48" aria-hidden="true">
              <path pathLength={1} d="M13 25.5 20.5 33 35.5 16" />
            </svg>
            <span className={styles.burst} aria-hidden="true">
              {SPARKS.map((spark, index) => (
                <i
                  key={index}
                  style={
                    {
                      "--angle": `${spark.angle}deg`,
                      "--reach": `${spark.reach}px`,
                      "--order": index % 4,
                    } as CSSProperties
                  }
                />
              ))}
            </span>
          </>
        )}
        {status === "failed" && <WarningIcon className={styles.mark} />}
        {status === "blocked" && <SlashCircleIcon className={styles.blocked} />}
      </div>
      <span className={styles.title} title={title}>
        {title}
      </span>
    </div>
  );
}
