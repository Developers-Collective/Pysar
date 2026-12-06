import { useRef } from "react";
import { ExclamationIcon } from "../../../ui/icons";
import styles from "./Score.module.css";
import type { ScoreStatus } from "./scoreViewTypes";
import { PASS_TITLE, pausedLabel, SCORE_STALE, staleTitle } from "./scoreWords";

/**
 * Overview strip of the whole pass under the lanes, with a draggable window for
 * the visible range.
 */
export function Navigator({
  canvas,
  left,
  span,
  scale,
  onScroll,
}: {
  canvas: React.RefObject<HTMLCanvasElement | null>;
  left: number;
  span: number;
  scale: number;
  onScroll(at: number): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const grab = useRef<number | null>(null);
  const at = (clientX: number) => {
    const rect = box.current!.getBoundingClientRect();
    return ((clientX - rect.left) / rect.width) * scale;
  };
  return (
    <div
      className={styles.navigator}
      ref={box}
      title={PASS_TITLE}
      onPointerDown={event => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const t = at(event.clientX);
        grab.current = t >= left && t <= left + span ? t - left : span / 2;
        onScroll(t - grab.current);
      }}
      onPointerMove={event => {
        if (grab.current !== null) {
          onScroll(at(event.clientX) - grab.current);
        }
      }}
      onPointerUp={() => {
        grab.current = null;
      }}
      onPointerCancel={() => {
        grab.current = null;
      }}
    >
      <canvas ref={canvas} />
      <div
        className={styles.window}
        style={{
          left: `${(left / scale) * 100}%`,
          width: `${Math.max(1, (span / scale) * 100)}%`,
        }}
      />
    </div>
  );
}

/**
 * The score's status in the score's toolbar, like "Updating" or "Score
 * paused". Nothing shows while the score is up to date.
 *
 * Pass short when the toolbar has room for one word only. Pass compact to
 * leave the reason out of a paused score's label. The hint always holds the
 * full message. A click on a paused score calls onProblems.
 */
export function ScoreState({
  status,
  message,
  short,
  compact,
  onProblems,
}: {
  status: ScoreStatus;
  message: string;
  short: boolean;
  compact: boolean;
  onProblems(): void;
}) {
  if (status === "updating") {
    return (
      <span className={styles.state} data-state="updating" role="status">
        <span className={styles.spinner} />
        {!short && "Updating"}
      </span>
    );
  }

  if (status === "stale") {
    return (
      <button
        type="button"
        className={styles.state}
        data-state="stale"
        title={staleTitle(message)}
        onClick={onProblems}
      >
        <ExclamationIcon />
        {short ? "Paused" : compact || !message ? "Score paused" : pausedLabel(message)}
      </button>
    );
  }
  if (status === "error") {
    return (
      <span className={styles.state} data-state="error" title={message}>
        Score not updated
      </span>
    );
  }

  return null;
}

/**
 * What the lanes show while there is no score: a loading skeleton, or why
 * the score is missing. After an error it offers Retry.
 */
export function Placeholder({ status, message, onRetry }: { status: ScoreStatus; message: string; onRetry(): void }) {
  if (status === "loading" || status === "updating") {
    return (
      <div className={styles.placeholder} role="status" aria-label="Loading…">
        {[0, 1, 2, 3, 4].map(i => (
          <span key={i} />
        ))}
      </div>
    );
  }
  return (
    <div className={styles.unavailable} title={message}>
      <span className={styles.staff} aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
      </span>
      <span className={styles.caption}>
        {status === "missing" ? "Score unavailable" : status === "stale" ? SCORE_STALE : "No score"}
      </span>
      {status !== "missing" && message && <small>{message}</small>}
      {status === "error" && (
        <button type="button" className={styles.retry} onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
