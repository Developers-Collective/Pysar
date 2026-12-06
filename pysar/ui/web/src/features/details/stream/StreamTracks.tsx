import { type CSSProperties } from "react";
import type { StreamAudio } from "../../../../shared/details";
import view from "../../../ui/details/Details.module.css";
import { trackHint, tracksTitle, VOLUME_SHORT } from "../detailsWords";

export type Track = StreamAudio["tracks"][number];

/** A track's stored full volume. MIDDLE is its stored center pan. */
export const FULL = 127;

export const MIDDLE = 64;

/**
 * One lane per track across the stereo field, with its volume at the end. Pan
 * numbers show only off center. Stored values are in each lane's hint.
 *
 * flags has a bit for each track that plays. Without flags every track plays.
 * Pass file when the stream file is opened on its own. The mix then comes from
 * the file, even where an archive would store it.
 */
export function Tracks({ audio, flags, file }: { audio: StreamAudio; flags: number | undefined; file: boolean }) {
  const { tracks } = audio;
  const archive = audio.tracksFrom === "archive" && !file;
  const heading = (
    <h4 className={view.heading} title={tracksTitle(tracks.length > 1, archive)}>
      Tracks
    </h4>
  );

  // A lone track needs no number. The audio facts already show its channels.
  const only = tracks.length === 1;
  const played = (index: number) => flags === undefined || Boolean(flags & (1 << index));

  // Mono tracks playing the channel of their own index don't need a channel
  // label.
  const plain = tracks.every((track, index) => track.channels.length === 1 && track.channels[0] === index);
  return (
    <section className={view.section}>
      {heading}
      <ol className={view.lanes}>
        <li className={view.axis} aria-hidden="true">
          <span className={view.field}>
            <span>L</span>
            <span>C</span>
            <span>R</span>
          </span>
          <span className={view.volumeHead}>
            <span className={view.long}>Volume</span>
            <span className={view.short}>{VOLUME_SHORT}</span>
          </span>
        </li>
        {tracks.map((track, index) => {
          const off = !played(index);
          return (
            <li
              key={index}
              className={view.lane}
              data-off={off || undefined}
              title={hint(track, only ? null : index, off)}
            >
              {!only && <span className={view.trackNumber}>{index + 1}</span>}
              {!only && !plain && <span className={view.trackChannels}>{channelList(track.channels)}</span>}
              <Lane track={track} />
              <span className={view.pan}>{side(track.pan)}</span>
              <span
                className={view.volume}
                data-level={track.volume === FULL ? "full" : track.volume > FULL ? "loud" : undefined}
              >
                {percent(track.volume)}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/**
 * A lane from full left to full right. The mark is a dot for one channel and a
 * bar for more. It's fainter when quieter and ringed above full volume.
 */
export function Lane({ track }: { track: Track }) {
  const style = { "--at": place(track.pan), "--level": 0.3 + 0.7 * Math.min(1, track.volume / FULL) } as CSSProperties;
  return (
    <span className={view.field}>
      <span
        className={view.mark}
        style={style}
        data-stereo={track.channels.length > 1 || undefined}
        data-loud={track.volume > FULL || undefined}
      />
    </span>
  );
}

export function hint(track: Track, index: number | null, off: boolean): string {
  return trackHint(track, index, { volume: percent(track.volume), pan: heard(track.pan) }, off);
}

/**
 * Format zero-based channels as 1-based numbers, like "1, 4". Use an en dash
 * when every channel forms one consecutive run.
 */
export function channelList(channels: number[]): string {
  const numbers = channels.map(channel => channel + 1);
  const run = numbers.every((number, index) => index === 0 || number - 1 === numbers[index - 1]);
  return run && numbers.length > 1 ? `${numbers[0]}–${numbers[numbers.length - 1]}` : numbers.join(", ");
}

/**
 * The mark's place in the lane, from 0 at full left to 1 at full right. A pan
 * of 64 sits at 0.5. The sides are uneven: 0 to 64 left, 64 to 127 right.
 */
export function place(pan: number): number {
  const clamped = Math.min(127, Math.max(0, pan));
  return clamped <= MIDDLE ? clamped / MIDDLE / 2 : 0.5 + (clamped - MIDDLE) / (127 - MIDDLE) / 2;
}

/**
 * Format stored pan (0 to 127) as a percentage such as "L38" or "R51". Return
 * null at center (64).
 */
export function side(pan: number): string | null {
  const offset = pan - MIDDLE;
  return offset === 0
    ? null
    : offset < 0
      ? `L${Math.round((-offset / 64) * 100)}`
      : `R${Math.round((offset / 63) * 100)}`;
}

/** Describe stored pan from 0 to 127 as "center" or "38% left". */
export function heard(pan: number): string {
  const offset = pan - MIDDLE;
  return offset === 0
    ? "center"
    : offset < 0
      ? `${Math.round((-offset / 64) * 100)}% left`
      : `${Math.round((offset / 63) * 100)}% right`;
}

export function percent(volume: number): string {
  return `${Math.round((volume / FULL) * 100)}%`;
}
