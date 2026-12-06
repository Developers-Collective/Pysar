import { type CSSProperties, useEffect, useRef } from "react";
import { keyTitle, playKeyLabel } from "./editorWords";
import styles from "./SequenceEditor.module.css";
import { keyCap, keys, noteName, pianoKeys } from "./sequenceKeyboardModel";
import { keyGradient, keyTracks } from "./trackColors";
import type { KeyboardNotes } from "./useKeyboardNotes";
import type { LiveKeys } from "./useLiveKeys";

/**
 * The sequence keyboard's piano keys.
 *
 * The piano shows count keys from the MIDI note start. base is the note that
 * the first computer key plays, and the piano scrolls to it. The keys that
 * the playing sound sounds light up in their tracks' colors and scroll into
 * view.
 */
export function Piano({
  start,
  count,
  base,
  disabled,
  notes,
  live,
  onGrab,
}: {
  start: number;
  count: number;
  base: number;

  /** Set while the keyboard has no bank to play notes with. */
  disabled: boolean;
  notes: KeyboardNotes;
  live: LiveKeys;

  /** Called when the pointer presses a key, to focus the keyboard. */
  onGrab(): void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const { keys: pianoNotes, whiteCount } = pianoKeys(start, count);

  // Keep a sounding key in view while the sound plays.
  useEffect(() => {
    const container = scroll.current;
    const key = container?.querySelector<HTMLElement>('[data-live="true"]');
    if (!key || !container) {
      return;
    }

    const center = key.offsetLeft + key.offsetWidth / 2;
    if (center < container.scrollLeft + 12 || center > container.scrollLeft + container.clientWidth - 12) {
      container.scrollLeft = center - container.clientWidth / 2;
    }
  }, [live.mask, count, start]);

  // Center the octave that the computer keys play.
  useEffect(() => {
    const container = scroll.current;
    const key = container?.querySelector<HTMLElement>(`[data-note="${base}"]`);
    if (container && key) {
      container.scrollLeft = key.offsetLeft - container.clientWidth / 2;
    }
  }, [count, base]);

  return (
    <div className={styles.pianoScroll} ref={scroll}>
      <div className={styles.piano} style={{ minWidth: whiteCount * 22 }}>
        {pianoNotes.map(({ note, black, index }) => {
          const tracks = keyTracks(live.tracks, note);
          const computerKey = keys[note - base];
          return (
            <button
              key={note}
              className={black ? styles.blackKey : styles.whiteKey}
              title={keyTitle(noteName(note), tracks)}
              data-tracks={tracks.join(",")}
              data-note={note}
              data-live={live.sounds(note)}
              aria-label={playKeyLabel(noteName(note))}
              aria-pressed={notes.isDown(note)}
              disabled={disabled}
              style={
                {
                  left: `${(index / whiteCount) * 100}%`,
                  width: `${((black ? 0.64 : 1) / whiteCount) * 100}%`,
                  "--live-fill": keyGradient(tracks),
                } as CSSProperties
              }
              onPointerDown={event => {
                if (event.button !== 0) {
                  return;
                }

                event.preventDefault();
                onGrab();
                event.currentTarget.setPointerCapture(event.pointerId);
                notes.press(`pointer-${event.pointerId}`, note);
              }}
              onPointerUp={event => {
                notes.release(`pointer-${event.pointerId}`);
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId);
                }
              }}
              onPointerMove={notes.slideOff}
              onPointerLeave={event => notes.release(`pointer-${event.pointerId}`)}
              onPointerCancel={event => notes.release(`pointer-${event.pointerId}`)}
              onLostPointerCapture={event => notes.release(`pointer-${event.pointerId}`)}
              onKeyDown={event => {
                if (event.key === " " || event.key === "Enter") {
                  event.preventDefault();
                  if (!event.repeat) {
                    notes.press(`key-${note}`, note);
                  }
                }
              }}
              onKeyUp={event => {
                if (event.key === " " || event.key === "Enter") {
                  notes.release(`key-${note}`);
                }
              }}
            >
              <span>{noteName(note)}</span>
              {!black && <small>{computerKey && keyCap(computerKey)}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
