import { type CSSProperties, useRef, useState } from "react";
import type { SoundPlayer } from "../player/SoundPlayer";
import { trackChipTitle } from "./editorWords";
import { KeyboardControls } from "./KeyboardControls";
import { Piano } from "./Piano";
import styles from "./SequenceEditor.module.css";
import {
  type KeyboardPreferences,
  type KeySpan,
  keys,
  keyWindow,
  soundsOutside,
  spanOutside,
} from "./sequenceKeyboardModel";
import { trackColor } from "./trackColors";
import { useKeyboardInstrument } from "./useKeyboardInstrument";
import { useKeyboardNotes } from "./useKeyboardNotes";
import { type LiveKeys, useLiveKeys } from "./useLiveKeys";

/**
 * The sequence editor's piano keyboard.
 *
 * The keyboard plays notes with a program from the banks of the sound that
 * plays focusLabel. The computer keys, the mouse and MIDI devices play it.
 * With Live keys on, the keys light up while that sound plays them.
 *
 * tracks are the sequence's tracks that play notes. The legend lists them
 * from the start and lights up the ones that sound. Without them, the
 * legend lists each track once it has sounded.
 *
 * span is the keys that the sequence's notes play. With it, the hint about
 * notes outside the piano shows from the start. Without it, the hint shows
 * while such a note sounds.
 */
export function SequenceKeyboard(props: {
  documentId: string;
  soundId: number;
  focusLabel: string;
  revision: number;
  transport: SoundPlayer;
  tracks: readonly number[];
  span: KeySpan | null;
  preferences: KeyboardPreferences;
}) {
  const { documentId, soundId, focusLabel, revision, transport, tracks, span, preferences } = props;
  const root = useRef<HTMLDivElement>(null);
  const [keyCount, setKeyCount] = useState(preferences.keyCount);
  const [octave, setOctave] = useState(preferences.octave);
  const instrument = useKeyboardInstrument({ documentId, soundId, focusLabel, revision });
  const notes = useKeyboardNotes(documentId, instrument, octave);
  const live = useLiveKeys({ transport, documentId, soundId, focusLabel, preferences });

  // The note that the first computer key plays.
  const base = (octave + 1) * 12;
  const { start, count } = keyWindow(keyCount, octave, span);
  const outsideRange = span ? spanOutside(span, start, count) : soundsOutside(live.mask, start, count);
  const error = instrument.error || notes.error;

  function changeOctave(value: number) {
    preferences.octave = value;
    setOctave(value);
  }

  function changeKeyCount(value: number) {
    preferences.keyCount = value;
    setKeyCount(value);
  }

  return (
    <div
      ref={root}
      className={styles.keyboard}
      role="group"
      aria-label="Sequence keyboard"
      tabIndex={0}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          notes.releaseAll();
        }
      }}
      onKeyDown={event => {
        if (
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLSelectElement
        ) {
          return;
        }

        const offset = keys.indexOf(event.code);
        if (offset >= 0 && base + offset <= 127) {
          event.preventDefault();
          if (!event.repeat) {
            notes.press(event.code, base + offset);
          }
        }
        if (event.key === "Escape") {
          notes.releaseAll();
        }
      }}
    >
      <KeyboardControls
        instrument={instrument}
        notes={notes}
        live={live}
        octave={octave}
        keyCount={keyCount}
        outsideRange={outsideRange}
        onOctave={changeOctave}
        onKeyCount={changeKeyCount}
      />
      {live.on && <TrackLegend tracks={tracks.length ? tracks : live.seenTracks} live={live} />}
      <Piano
        start={start}
        count={count}
        base={base}
        disabled={!instrument.bank}
        notes={notes}
        live={live}
        onGrab={() => root.current?.focus()}
      />
      {error && (
        <p className={styles.keyboardError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** One chip per track of the sequence, lit while the track sounds. */
function TrackLegend({ tracks, live }: { tracks: readonly number[]; live: LiveKeys }) {
  return (
    <div className={styles.trackLegend} role="group" aria-label="Live sequence tracks">
      <span>Tracks</span>
      {tracks.map(track => (
        <span
          key={track}
          className={styles.trackChip}
          data-track={track}
          data-active={live.tracks.some(item => item.track === track)}
          style={{ "--track-color": trackColor(track) } as CSSProperties}
          title={trackChipTitle(track)}
        >
          <i aria-hidden="true" />
          {track}
        </span>
      ))}
    </div>
  );
}
