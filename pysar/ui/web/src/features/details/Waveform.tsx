import { useId, useMemo } from "react";
import type { SoundRow } from "../../../shared/archives";
import { formatPlaybackTime as time } from "../player/playerTime";
import type { SoundPlayer } from "../player/SoundPlayer";
import { useSeekBar } from "../player/useSeekBar";
import { waveformLabel } from "./detailsWords";
import styles from "./stream/StreamInspector.module.css";

// The viewBox height. CSS stretches the drawing to the element's height.
const HEIGHT = 48;

/**
 * A sound's peaks as mirrored bars, with the loop shaded and a playhead while
 * this sound plays. The host computes the peaks.
 *
 * Also a seek bar (useSeekBar). A click plays from there and dragging scrubs
 * until release.
 */
export function Waveform({
  kind,
  peaks,
  pending,
  samples,
  loop,
  duration,
  documentId,
  sound,
  player,
}: {
  kind: "stream" | "wave";
  peaks: number[] | null;
  pending: boolean;
  samples: number;
  loop: { start: number; end: number } | null;
  duration: number;
  documentId: string;
  sound: SoundRow;
  player: SoundPlayer;
}) {
  const { shown, scrubbing, props } = useSeekBar({ documentId, sound, player, duration });
  const clip = useId();

  // Memoized because the player's state re-renders the waveform many times a
  // second. Each bar is at least a line tall so silence shows.
  const bars = useMemo(
    () =>
      (peaks ?? [])
        .map((peak, index) => {
          const half = Math.max(0.5, (peak * HEIGHT) / 2);
          return `M${index + 0.5} ${HEIGHT / 2 - half}V${HEIGHT / 2 + half}`;
        })
        .join(""),
    [peaks],
  );
  if (!peaks?.length) {
    return pending ? (
      <div className={styles.waveform} data-kind={kind} role="status" aria-label="Loading waveform" data-pending />
    ) : null;
  }

  const width = peaks.length;
  const at = (sample: number) => (samples > 0 ? (sample / samples) * width : 0);
  return (
    <div className={styles.waveform} data-kind={kind} data-seekable data-scrubbing={scrubbing || undefined} {...props}>
      <svg
        viewBox={`0 0 ${width} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={
          loop
            ? waveformLabel(time((loop.start / samples) * duration), time((loop.end / samples) * duration))
            : waveformLabel(null, null)
        }
      >
        {loop && (
          <rect
            className={styles.loopRegion}
            x={at(loop.start)}
            y={0}
            width={Math.max(0.5, at(loop.end) - at(loop.start))}
            height={HEIGHT}
          />
        )}
        {/* The played part is drawn brighter than what's ahead */}
        {shown !== null && (
          <clipPath id={clip}>
            <rect x={0} y={0} width={shown * width} height={HEIGHT} />
          </clipPath>
        )}
        <path className={styles.peaks} d={bars} data-ahead={shown !== null || undefined} />
        {shown !== null && <path className={styles.peaks} d={bars} clipPath={`url(#${clip})`} />}
        {loop && <path className={styles.loopStart} d={`M${at(loop.start)} 0V${HEIGHT}`} />}
        {shown !== null && <path className={styles.playhead} d={`M${shown * width} 0V${HEIGHT}`} />}
      </svg>
    </div>
  );
}
