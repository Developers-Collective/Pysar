import { Fragment, type KeyboardEvent, type PointerEvent, type ReactNode, useId } from "react";
import { soundLabel } from "../../core/wording/words";
import { PlaybackIcon } from "../../ui/icons";
import exporting from "../../ui/sheet/ExportOptions.module.css";
import kit from "../../ui/sheet/Sheet.module.css";
import { formatPlaybackTime, keyboardSeek } from "../player/playerTime";
import styles from "./ReplaceSheet.module.css";
import { factRows, sharedChoices } from "./replaceModel";
import type { RegionChoices, ReplacePlan } from "./replaceTypes";
import { ENCODING_PICKED, NO_OWN_FILE, REGIONS_TITLE, regionsHeading, SHARED_HEADING } from "./replaceWords";
import type { Audition } from "./useReplacementAudition";

/**
 * The facts of the current audio and of the replacement, side by side.
 * Without a plan the cells show placeholders until the host sends one.
 */
export function Compare({ plan }: { plan: ReplacePlan | null }) {
  const rows = plan
    ? factRows(plan)
    : ["File", "Channels", "Sample rate", "Loop", "Length"].map(label => ({
        label,
        current: "",
        replacement: "",
        differs: false,
      }));
  return (
    <div className={styles.compare} role="table" aria-label="Current and replacement" aria-busy={!plan || undefined}>
      <span role="columnheader" />
      <span role="columnheader" className={styles.column}>
        Current
      </span>
      <span role="columnheader" className={styles.column}>
        Replacement
      </span>
      {rows.map(row => (
        <Fragment key={row.label}>
          <span role="rowheader" className={styles.fact}>
            {row.label}
          </span>
          {[row.current, row.replacement].map((value, at) => (
            <span
              key={at}
              role="cell"
              title={value || undefined}
              className={`${styles.value} ${row.label === "File" ? styles.file : ""}`}
              data-differs={(at === 1 && row.differs) || undefined}
            >
              {plan ? value : <span className={kit.placeholder} />}
            </span>
          ))}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * The audition controls: Play, the switch between Current and Replacement
 * and the position slider.
 */
export function AuditionBar({ audition, disabled }: { audition: Audition; disabled: boolean }) {
  const { view, side, position, duration } = audition;
  const playing = view.side === side && view.playing;
  const share = duration ? Math.min(1, position / duration) : 0;

  function seekAt(event: PointerEvent<HTMLDivElement>) {
    if (!duration || event.button !== 0) {
      return;
    }

    const box = event.currentTarget.getBoundingClientRect();
    audition.seek(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * duration);
  }

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!duration) {
      return;
    }

    const next = keyboardSeek(event.key, position, duration, event.shiftKey);
    if (next === null) {
      return;
    }

    event.preventDefault();
    audition.seek(next);
  }

  return (
    <div className={styles.audition}>
      <button
        type="button"
        className={styles.play}
        disabled={disabled || !audition.playable}
        aria-pressed={playing}
        aria-label={playing ? "Pause" : "Play"}
        title={playing ? "Pause (Space)" : "Play (Space)"}
        onClick={audition.toggle}
      >
        <PlaybackIcon pause={playing} />
      </button>
      {audition.switchable && (
        <div
          role="radiogroup"
          aria-label="Plays"
          className={`${kit.segmented} ${styles.sides}`}
          onKeyDown={event => {
            if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
              return;
            }

            event.preventDefault();
            audition.switchTo(side === "current" ? "replacement" : "current");
          }}
        >
          <span className={kit.thumb} style={{ translate: side === "replacement" ? "100% 0" : undefined }} />
          {(["current", "replacement"] as const).map(each => (
            <button
              key={each}
              type="button"
              role="radio"
              aria-checked={side === each}
              tabIndex={side === each ? 0 : -1}
              disabled={disabled}
              onClick={() => audition.switchTo(each)}
            >
              {each === "current" ? "Current" : "Replacement"}
            </button>
          ))}
        </div>
      )}
      <div
        className={styles.track}
        role="slider"
        tabIndex={duration ? 0 : -1}
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={duration ?? 0}
        aria-valuenow={position}
        aria-valuetext={formatPlaybackTime(position)}
        onPointerDown={seekAt}
        onKeyDown={onKey}
      >
        <span style={{ width: `${share * 100}%` }} />
      </div>
      <span className={styles.time}>
        {view.error ? (
          <span className={styles.error} title={view.error}>
            {view.error}
          </span>
        ) : (
          <>
            {formatPlaybackTime(position)}
            <span> /{duration === null ? "–" : formatPlaybackTime(duration)}</span>
          </>
        )}
      </span>
    </div>
  );
}

/** Choose whether replacement affects every sound sharing the file. */
export function SharedFile({
  plan,
  only,
  disabled,
  onOnly,
}: {
  plan: ReplacePlan;
  only: boolean;
  disabled: boolean;
  onOnly(value: boolean): void;
}) {
  const id = useId();
  const shared = plan.shared!;
  const choices = sharedChoices(shared);
  return (
    <section className={`${exporting.group} ${styles.choices}`} aria-labelledby={id}>
      <h3 id={id} className={exporting.heading}>
        {SHARED_HEADING}
      </h3>
      <div className={styles.options} role="radiogroup" aria-labelledby={id}>
        <Option
          name={id}
          checked={only}
          disabled={disabled || !shared.canSplit}
          title={
            <>
              Only <span className={styles.mono}>{soundLabel(plan.soundId, plan.name)}</span>
            </>
          }
          sub={shared.canSplit ? choices.only.sub : NO_OWN_FILE}
          onChange={() => onOnly(true)}
        />
        <Option
          name={id}
          checked={!only}
          disabled={disabled}
          title={choices.both.title}
          sub={choices.both.sub}
          onChange={() => onOnly(false)}
        />
      </div>
    </section>
  );
}

/** The choices for what new audio does with the stream's regions. */
export function Regions({
  choices,
  value,
  disabled,
  onChange,
}: {
  choices: RegionChoices;
  value: string | null;
  disabled: boolean;
  onChange(value: string): void;
}) {
  const id = useId();
  return (
    <section className={`${exporting.group} ${styles.choices}`} aria-labelledby={id}>
      <h3 id={id} className={exporting.heading} title={REGIONS_TITLE}>
        {regionsHeading(choices.count)}
      </h3>
      <div className={styles.options} role="radiogroup" aria-labelledby={id}>
        {choices.choices.map(choice => (
          <Option
            key={choice.value}
            name={id}
            checked={value === choice.value}
            disabled={disabled}
            title={choice.label}
            sub={choice.consequence}
            onChange={() => onChange(choice.value)}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * One radio choice of the sheet. sub goes under the title and says what the
 * choice does.
 */
export function Option({
  name,
  checked,
  disabled,
  title,
  sub,
  onChange,
}: {
  name: string;
  checked: boolean;
  disabled: boolean;
  title: ReactNode;
  sub: string;
  onChange(): void;
}) {
  return (
    <label className={styles.option} data-disabled={disabled || undefined}>
      <input type="radio" name={name} checked={checked} disabled={disabled} onChange={onChange} />
      <span className={styles.optionText}>
        <span className={styles.optionTitle}>{title}</span>
        <span className={styles.optionSub}>{sub}</span>
      </span>
    </label>
  );
}

/**
 * The Details disclosure: the encoding and where the audio is stored. The
 * disclosure starts closed.
 */
export function Details({
  id,
  plan,
  only,
  encoding,
  disabled,
  onEncoding,
}: {
  id: string;
  plan: ReplacePlan;
  only: boolean;
  encoding: string | null;
  disabled: boolean;
  onEncoding(value: string): void;
}) {
  const own = plan.shared?.canSplit && only;
  const stored = own ? plan.shared!.ownPath : plan.storedPath;
  return (
    <details className={styles.details}>
      <summary>Details</summary>
      <div className={styles.detailRows}>
        {plan.encodings.length > 0 && (
          <Row id={`${id}-encoding`} label="Encoding">
            <select
              id={`${id}-encoding`}
              className={`${kit.select} ${exporting.control}`}
              title={plan.encodingFromOriginal && encoding === plan.encodings[0]?.value ? ENCODING_PICKED : undefined}
              value={encoding ?? ""}
              disabled={disabled || plan.encodings.length < 2}
              onChange={event => onEncoding(event.target.value)}
            >
              {plan.encodings.map(option => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Row>
        )}
        <div className={exporting.row}>
          <span className={exporting.label}>Stored in</span>
          <span className={`${styles.stored} ${stored ? styles.file : ""}`} title={stored ?? undefined}>
            {stored ?? "The archive"}
          </span>
        </div>
      </div>
    </details>
  );
}

/** A one-line field with its label. */
export function Row({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className={exporting.row}>
      <label className={exporting.label} htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}
