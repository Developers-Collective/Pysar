// The selected wave's waveform in Details, over its time ruler. A click on
// the waveform plays the wave. Only this part follows the playhead frame by
// frame. The rest of Details renders once per wave.

import { useId, useMemo } from "react";
import type { ArchiveWave, WavePeaks, WavePreview } from "../../../shared/waves";
import type { WavePlayback } from "./useWavePlayback";
import { useWavePosition } from "./useWavePosition";
import styles from "./WaveDetails.module.css";
import { peakPath, xOf } from "./waveformModel";
import { formatSeconds, waveKey } from "./wavesModel";
import { NO_SAMPLES, playHint, playLabel, stopLabel, WAVE_UNREADABLE, waveTitle } from "./wavesWords";

// The waveform's viewBox height. CSS stretches the drawing to the real height.
const HEIGHT = 64;

interface WaveformProps {
  archiveId: string;
  wave: ArchiveWave;
  playback: WavePlayback;
}

/**
 * The wave's waveform over its time ruler. The part already heard shows
 * brighter while the wave plays. A click on the waveform plays the wave, or
 * stops it while it plays.
 *
 * A wave without samples to draw shows why in place of both.
 */
export function Waveform({ archiveId, wave, playback }: WaveformProps) {
  const { row, peaks } = wave;
  const position = useWavePosition(playback.player, archiveId, row, wave.duration);
  if (!peaks || !peakCount(peaks) || row.error) {
    return (
      <div className={styles.overview} data-empty="">
        {row.error ? WAVE_UNREADABLE : NO_SAMPLES}
      </div>
    );
  }

  const playing = playback.playing === waveKey(row);
  const title = waveTitle(row.name, row.index);

  return (
    <>
      <button
        type="button"
        className={styles.overview}
        aria-label={playing ? stopLabel(title) : playLabel(title)}
        title={playHint(playing)}
        onClick={() => playback.toggle(row)}
      >
        <Peaks wave={wave} peaks={peaks} position={position} />
      </button>
      <Ruler wave={wave} />
    </>
  );
}

// How many peak slices to draw: the shorter of the min and max lists.
const peakCount = (peaks: WavePeaks) => Math.min(peaks.min.length, peaks.max.length);

interface PeaksProps {
  wave: WavePreview;
  peaks: WavePeaks;

  /**
   * The playhead in seconds while the wave plays, else null. The part before
   * it is drawn brighter.
   */
  position: number | null;
}

/** A wave's waveform as peak bars with the loop shaded. */
function Peaks({ wave, peaks, position }: PeaksProps) {
  const clip = useId();
  const bars = useMemo(() => peakPath(peaks, HEIGHT), [peaks]);
  const width = peakCount(peaks);
  const { samples, sampleRate: rate, loop } = wave.row;
  const at = (sample: number) => xOf(sample, samples, width);
  const head = position === null || rate <= 0 ? null : at(position * rate);

  return (
    <svg viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      {loop && (
        <rect
          className={styles.loopRegion}
          x={at(loop[0])}
          y={0}
          width={Math.max(0.5, at(loop[1]) - at(loop[0]))}
          height={HEIGHT}
        />
      )}
      <path className={styles.middle} d={`M0 ${HEIGHT / 2}H${width}`} />
      <path className={styles.peaks} d={bars} data-ahead={head !== null || undefined} />
      {head !== null && (
        <>
          <clipPath id={clip}>
            <rect x={0} y={0} width={head} height={HEIGHT} />
          </clipPath>
          <path className={styles.peaks} d={bars} clipPath={`url(#${clip})`} />
        </>
      )}
      {loop && (
        <path
          className={styles.loopEdge}
          d={`M${at(loop[0])} 0V${HEIGHT}M${Math.min(width - 0.5, at(loop[1]))} 0V${HEIGHT}`}
        />
      )}
      {head !== null && <path className={styles.playhead} d={`M${head} 0V${HEIGHT}`} />}
    </svg>
  );
}

/**
 * The time labels under the waveform: 0:00, the wave's length and the loop
 * start. The loop start shows only when it sits far enough from both ends
 * to fit between them.
 */
function Ruler({ wave }: { wave: ArchiveWave }) {
  const { loop, samples, sampleRate: rate } = wave.row;
  const share = loop && samples > 0 ? loop[0] / samples : null;
  const named = share !== null && share > 0.14 && share < 0.86;

  return (
    <div className={styles.ruler} aria-hidden="true">
      <span>0:00</span>
      {named && (
        <span className={styles.loopMark} style={{ left: `${share * 100}%` }}>
          {formatSeconds(loop![0] / rate)}
        </span>
      )}
      <span>{formatSeconds(wave.duration)}</span>
    </div>
  );
}
