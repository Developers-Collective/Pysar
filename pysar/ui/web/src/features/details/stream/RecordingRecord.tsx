// What the game keeps about a Switch recording beside its audio
// (views/alto_recordings.py): the BARS entry's AMTA record. Wonder's voice
// lines also have a voice table. Replacing the audio measures the peak and
// loudness again. The markers are edited in RecordingEditor.tsx.

import type { RecordingInfo, RecordingMarker } from "../../../../shared/details";
import { plural } from "../../../core/wording/words";
import view from "../../../ui/details/Details.module.css";
import { voiceTableNote } from "../detailsWords";
import styles from "../GameInfo.module.css";

/** The Game record section: what the game keeps about a recording. */
export function RecordingRecord({ recording, sampleRate }: { recording: RecordingInfo; sampleRate: number | null }) {
  const metadata = recording.metadata;
  if (!metadata && !recording.voiceTable) {
    return null;
  }

  const title = "Game record";
  return (
    <section className={view.section} aria-label={title}>
      <h4 className={view.heading}>{title}</h4>
      {metadata && (
        <dl className={styles.facts}>
          <dt>Resource</dt>
          <dd>{metadata.resource}</dd>
          <dt>Plays</dt>
          <dd>
            {metadata.streamed ? "Streamed" : "From memory"}
            {metadata.loops ? " and loops" : ""}
          </dd>
          {metadata.peak !== null && (
            <>
              <dt>Peak</dt>
              <dd>{decibels(metadata.peak)}</dd>
            </>
          )}
          {metadata.integrated !== null && (
            <>
              <dt>Loudness</dt>
              <dd>{lufs(metadata.integrated)}</dd>
            </>
          )}
          {metadata.momentary !== null && (
            <>
              <dt>Loudest moment</dt>
              <dd>{lufs(metadata.momentary)}</dd>
            </>
          )}
        </dl>
      )}
      {metadata && metadata.markers.length > 0 && (
        <ul className={styles.lines} aria-label="Markers">
          {metadata.markers.map((marker, index) => (
            <li key={index}>
              {markerName(marker)} at {position(marker.start, sampleRate)}
              {marker.length > 0 && ` for ${position(marker.length, sampleRate)}`}
            </li>
          ))}
        </ul>
      )}
      {recording.voiceTable && <p className={view.note}>{voiceTableNote(recording.voiceTable)}</p>}
    </section>
  );
}

/**
 * A level given as a fraction of full scale, as text in dBFS: 0.5 is
 * "-6.0 dBFS". A level of 0 is "Silent".
 */
export function decibels(level: number): string {
  return level > 0 ? `${(20 * Math.log10(level)).toFixed(1)} dBFS` : "Silent";
}

export function lufs(value: number): string {
  return Number.isFinite(value) && value > -200 ? `${value.toFixed(1)} LUFS` : "Silent";
}

/**
 * A sample position as text, like "1.500 s (66,150 samples)". Without a
 * sample rate it's only "66,150 samples".
 */
export function position(samples: number, rate: number | null): string {
  const count = plural(samples, "sample");
  return rate ? `${(samples / rate).toFixed(3)} s (${count})` : count;
}

export function markerName(marker: RecordingMarker): string {
  return marker.name || `Marker ${marker.id}`;
}
