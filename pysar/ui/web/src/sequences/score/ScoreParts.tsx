import { useRef } from 'react';
import { ExclamationIcon } from '../../icons';
import type { ScoreStatus } from './ScoreView';
import styles from './Score.module.css';

/** Overview strip of the whole pass under the lanes, with a draggable window for the visible range. */
export function Navigator({ canvas, left, span, scale, onScroll }: {
  canvas: React.RefObject<HTMLCanvasElement | null>; left: number; span: number; scale: number; onScroll(at: number): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const grab = useRef<number | null>(null);
  const at = (clientX: number) => {
    const rect = box.current!.getBoundingClientRect();
    return (clientX - rect.left) / rect.width * scale;
  };
  return <div className={styles.navigator} ref={box} title="The whole pass: drag the window to move through it"
    onPointerDown={event => {
      event.currentTarget.setPointerCapture(event.pointerId);
      const t = at(event.clientX);
      grab.current = t >= left && t <= left + span ? t - left : span / 2;
      onScroll(t - grab.current);
    }}
    onPointerMove={event => { if (grab.current !== null) onScroll(at(event.clientX) - grab.current); }}
    onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}>
    <canvas ref={canvas} />
    <div className={styles.window} style={{ left: `${left / scale * 100}%`, width: `${Math.max(1, span / scale * 100)}%` }} />
  </div>;
}

/** The score's status in the bar.

    short and compact shorten the text when the bar is tight. The full message is in the hint. */
export function ScoreState({ status, message, short, compact, onProblems }: { status: ScoreStatus; message: string; short: boolean; compact: boolean; onProblems(): void }) {
  if (status === 'updating') return <span className={styles.state} data-state="updating" role="status"><span className={styles.spinner} />{!short && 'Updating'}</span>;
  if (status === 'stale') return <button type="button" className={styles.state} data-state="stale" title={`The score waits for the MML to check out: ${message}. Click to see the mistakes`} onClick={onProblems}>
    <ExclamationIcon />{short ? 'Paused' : compact || !message ? 'Score paused' : `Score paused · ${message}`}</button>;
  if (status === 'error') return <span className={styles.state} data-state="error" title={message}>Score not updated</span>;
  return null;
}

export function Placeholder({ status, message, onRetry }: { status: ScoreStatus; message: string; onRetry(): void }) {
  if (status === 'loading' || status === 'updating') return <div className={styles.placeholder} role="status" aria-label="Loading…">
    {[0, 1, 2, 3, 4].map(i => <span key={i} />)}</div>;
  return <div className={styles.unavailable} title={message}>
    <span className={styles.staff} aria-hidden="true"><span /><span /><span /><span /><span /></span>
    <span className={styles.caption}>{status === 'missing' ? 'Score unavailable' : status === 'stale' ? 'Fix MML errors to load the score.' : 'No score'}</span>
    {status !== 'missing' && message && <small>{message}</small>}
    {status === 'error' && <button type="button" className={styles.retry} onClick={onRetry}>Retry</button>}
  </div>;
}
