import { OUT_OF_RANGE, programOptionLabel } from "./editorWords";
import styles from "./SequenceEditor.module.css";
import { releaseKeyboardNotes } from "./sequenceHost";
import { FIT } from "./sequenceKeyboardModel";
import type { KeyboardInstrument } from "./useKeyboardInstrument";
import type { KeyboardNotes } from "./useKeyboardNotes";
import type { LiveKeys } from "./useLiveKeys";

/**
 * The row of controls above the sequence keyboard's piano: the bank and
 * instrument menus, the octave, the velocity, the piano's range, Live keys
 * and Release all notes.
 */
export function KeyboardControls({
  instrument,
  notes,
  live,
  octave,
  keyCount,
  outsideRange,
  onOctave,
  onKeyCount,
}: {
  instrument: KeyboardInstrument;
  notes: KeyboardNotes;
  live: LiveKeys;
  octave: number;

  /** The Range menu's value: 61, 88 or 128 keys, or FIT. */
  keyCount: number;

  /** Whether notes lie outside the piano. Shows the hint that widens it. */
  outsideRange: boolean;
  onOctave(octave: number): void;
  onKeyCount(keyCount: number): void;
}) {
  const { bank, bankIndex, program, programs, bankName } = instrument;

  return (
    <div className={styles.keyboardControls}>
      {bank && bank.banks.length > 1 && (
        <label>
          {"Bank "}
          <select
            aria-label="Keyboard bank"
            value={bankIndex}
            onChange={event => instrument.pickBank(Number(event.target.value))}
          >
            {bank.banks.map(item => (
              <option value={item.index} key={item.index}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label title={bankName}>
        Instrument{" "}
        <select
          aria-label="Keyboard instrument"
          value={program}
          disabled={!bank}
          onChange={event => instrument.pickProgram(Number(event.target.value))}
        >
          {(programs.length ? programs : [program]).map(id => (
            <option value={id} key={id}>
              {programOptionLabel(id, instrument.tracksOf(id))}
            </option>
          ))}
        </select>
      </label>
      <label>
        Octave{" "}
        <input
          aria-label="Keyboard octave"
          type="number"
          min={-1}
          max={9}
          value={octave}
          onChange={event => onOctave(Math.max(-1, Math.min(9, Number(event.target.value))))}
        />
      </label>
      <label>
        Velocity{" "}
        <input
          aria-label="Keyboard velocity"
          type="range"
          min={1}
          max={127}
          value={notes.velocity}
          onChange={event => notes.setVelocity(Number(event.target.value))}
        />
        <span>{notes.velocity}</span>
      </label>
      <label>
        Range{" "}
        <select aria-label="Keyboard range" value={keyCount} onChange={event => onKeyCount(Number(event.target.value))}>
          <option value={FIT}>Fit the notes</option>
          <option value={61}>61 keys</option>
          <option value={88}>88 keys</option>
          <option value={128}>All 128 keys</option>
        </select>
      </label>
      <label className={styles.liveKeys}>
        <input type="checkbox" checked={live.on} onChange={event => live.setOn(event.target.checked)} />
        Live keys
      </label>
      <span className={styles.keyboardBank} title={bankName}>
        {bankName ?? (instrument.error ? "Bank unavailable" : "Loading…")}
      </span>
      {/* In this row, the hint doesn't push the piano down when it shows. */}
      {outsideRange && (
        <button className={styles.rangeHint} onClick={() => onKeyCount(128)}>
          {OUT_OF_RANGE}
        </button>
      )}
      <button
        onClick={() => {
          notes.releaseAll();
          void releaseKeyboardNotes().catch(() => {});
        }}
      >
        Release all notes
      </button>
    </div>
  );
}
