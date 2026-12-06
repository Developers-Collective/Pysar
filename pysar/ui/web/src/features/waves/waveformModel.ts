// Draw a wave's sample peaks and follow its playhead. The waveform in Details
// and the toolbar player's clock read their positions here.

import type { WavePeaks, WaveRow } from "../../../shared/waves";

/**
 * An SVG path with one vertical bar per peak, for a drawing that is height
 * units tall. Each bar is at least 1 unit tall so silence stays visible.
 */
export function peakPath(peaks: WavePeaks, height: number): string {
  const middle = height / 2;
  const count = Math.min(peaks.min.length, peaks.max.length);
  const parts: string[] = [];
  const at = (value: number) => middle - Math.max(-1, Math.min(1, value)) * middle;
  for (let index = 0; index < count; index++) {
    const high = peaks.max[index]!;
    const low = peaks.min[index]!;
    let top = at(Math.max(high, low));
    let bottom = at(Math.min(high, low));
    if (bottom - top < 1) {
      const center = (top + bottom) / 2;
      top = center - 0.5;
      bottom = center + 0.5;
    }
    parts.push(`M${index + 0.5} ${round(top)}V${round(bottom)}`);
  }
  return parts.join("");
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Map a sample to x from 0 to width. Return 0 when samples is not positive. */
export function xOf(sample: number, samples: number, width: number): number {
  return samples > 0 ? Math.max(0, Math.min(width, (sample / samples) * width)) : 0;
}

/** One pass through the wave in seconds. 0 when the sample rate is unknown. */
export function passSeconds(row: Pick<WaveRow, "samples" | "sampleRate">): number {
  return row.sampleRate > 0 ? row.samples / row.sampleRate : 0;
}

/**
 * The wave's loop start and end in seconds. null when the wave doesn't loop
 * or has no sample rate.
 */
export function loopSeconds(row: Pick<WaveRow, "loop" | "sampleRate">): { start: number; end: number } | null {
  const { loop, sampleRate: rate } = row;
  return loop && rate > 0 ? { start: loop[0] / rate, end: loop[1] / rate } : null;
}

/**
 * The playhead's position in seconds after elapsed seconds of play.
 *
 * The playhead goes through the wave once and then wraps within the loop.
 * The loop is in seconds and its end is exclusive. Without a loop the
 * playhead stops at duration.
 */
export function playheadAt(elapsed: number, duration: number, loop: { start: number; end: number } | null): number {
  const played = Math.max(0, Number.isFinite(elapsed) ? elapsed : 0);
  if (!loop || loop.end <= loop.start) {
    return Math.min(played, duration);
  }

  if (played < loop.end) {
    return played;
  }

  return loop.start + ((played - loop.end) % (loop.end - loop.start));
}
