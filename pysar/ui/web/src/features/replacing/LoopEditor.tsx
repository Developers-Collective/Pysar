import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactElement, useId } from "react";
import { PlaybackIcon } from "../../ui/icons";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { formatPlaybackTime, keyboardSeek } from "../player/playerTime";
import styles from "./LoopEditor.module.css";
import { type LoopDraft, sampleAt, sampleTime } from "./loopEditModel";
import type { LoopEdit } from "./replaceTypes";
import { LOOP_AUDIO, LOOP_CUT_HINT, PREVIEW_HINT, SET_END_HINT, SET_START_HINT } from "./replaceWords";

interface LoopEditorProps {
  edit: LoopEdit;
  draft: LoopDraft;

  /** Why the draft's numbers set no loop. null while they do. */
  error: string | null;

  /**
   * Where the new audio plays or waits, in seconds. null while the sheet
   * plays the current audio. Set here takes the loop's start or end from it.
   */
  position: number | null;
  disabled: boolean;
  onChange(draft: LoopDraft): void;

  /**
   * Move the new audio to a time in seconds. A click or a drag on the strip
   * seeks there, and so do the arrow keys. Leave it out while the sheet
   * plays the current audio.
   */
  onSeek?(seconds: number): void;

  /**
   * Plays the audio with the loop, for a sheet that has no player of its
   * own. The editor then shows a play button beside the strip.
   */
  preview?: { available: boolean; playing: boolean; toggle(): void };
}

/**
 * The loop of new audio: whether it loops, and the loop's start and end in
 * samples with their times. A strip shows the loop within the whole audio,
 * the part after the loop end that isn't stored and where the audio plays.
 * The strip seeks like a player's position slider.
 */
export function LoopEditor(props: LoopEditorProps): ReactElement {
  const { edit, draft, error, position, disabled, onChange, onSeek, preview } = props;
  const id = useId();
  const off = disabled || !draft.looping;
  const share = (text: string): number => Math.max(0, Math.min(1, Number(text) / edit.samples || 0));
  const start = share(draft.start);
  const end = Math.max(start, share(draft.end));
  const head = position === null ? null : Math.min(1, sampleAt(edit, position) / edit.samples);
  const strip = { "--loop-start": `${start * 100}%`, "--loop-end": `${end * 100}%` } as CSSProperties;

  // The audio plays up to the loop end. A seek past it lands on the end.
  const total = edit.samples / edit.sampleRate;
  const reach = draft.looping ? end * total : total;
  const seeks = Boolean(onSeek) && !disabled;

  function seekAt(event: PointerEvent<HTMLDivElement>): void {
    const box = event.currentTarget.getBoundingClientRect();
    const at = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    onSeek?.(Math.min(at * total, reach));
  }

  function seekByKey(event: KeyboardEvent<HTMLDivElement>): void {
    const next = keyboardSeek(event.key, position ?? 0, reach, event.shiftKey);
    if (next !== null) {
      event.preventDefault();
      onSeek?.(next);
    }
  }

  const field = (key: "start" | "end", label: string, hint: string): ReactElement => (
    <div className={exporting.row}>
      <label className={exporting.label} htmlFor={`${id}-${key}`}>
        {label}
      </label>
      <div className={styles.point}>
        <span className={`${exporting.field} ${styles.samples}`}>
          <input
            id={`${id}-${key}`}
            inputMode="numeric"
            value={draft[key]}
            disabled={off}
            aria-invalid={Boolean(error) || undefined}
            onChange={event => onChange({ ...draft, [key]: event.target.value })}
          />
          <span className={exporting.unit}>samples</span>
        </span>
        <span className={styles.time}>{sampleTime(edit, draft[key])}</span>
        <button
          type="button"
          className={kit.button}
          title={hint}
          disabled={off || position === null}
          onClick={() => position !== null && onChange({ ...draft, [key]: String(sampleAt(edit, position)) })}
        >
          Set here
        </button>
      </div>
    </div>
  );

  return (
    <section className={exporting.group} aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`} className={exporting.heading}>
        Loop
      </h3>
      <div className={exporting.row}>
        <span />
        <label className={exporting.check} title={LOOP_CUT_HINT}>
          <input
            type="checkbox"
            checked={draft.looping}
            disabled={disabled}
            onChange={event => onChange({ ...draft, looping: event.target.checked })}
          />
          {LOOP_AUDIO}
        </label>
      </div>
      {field("start", "Start", SET_START_HINT)}
      {field("end", "End", SET_END_HINT)}
      <div className={exporting.row}>
        {preview ? (
          <button
            type="button"
            className={styles.play}
            aria-pressed={preview.playing}
            aria-label={preview.playing ? "Pause" : "Play"}
            title={preview.playing ? "Pause" : PREVIEW_HINT}
            disabled={disabled || !preview.available}
            onClick={preview.toggle}
          >
            <PlaybackIcon pause={preview.playing} />
          </button>
        ) : (
          <span />
        )}
        <div
          className={styles.strip}
          data-looping={draft.looping || undefined}
          data-seeks={seeks || undefined}
          style={strip}
          role="slider"
          tabIndex={seeks ? 0 : -1}
          aria-label="Position"
          aria-disabled={!seeks || undefined}
          aria-valuemin={0}
          aria-valuemax={reach}
          aria-valuenow={position ?? 0}
          aria-valuetext={formatPlaybackTime(position ?? 0)}
          onPointerDown={event => {
            if (seeks && event.button === 0) {
              event.currentTarget.setPointerCapture(event.pointerId);
              seekAt(event);
            }
          }}
          onPointerMove={event => {
            if (seeks && event.currentTarget.hasPointerCapture(event.pointerId)) {
              seekAt(event);
            }
          }}
          onKeyDown={seeks ? seekByKey : undefined}
        >
          <span className={styles.range} />
          <span className={styles.cut} />
          {head !== null && <i className={styles.head} style={{ left: `${head * 100}%` }} />}
        </div>
      </div>
      {error && (
        <div className={exporting.row}>
          <span />
          <p className={styles.error} role="alert">
            {error}
          </p>
        </div>
      )}
    </section>
  );
}
