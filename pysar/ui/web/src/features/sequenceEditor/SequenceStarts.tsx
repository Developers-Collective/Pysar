import { type Ref, useContext } from "react";
import type { SequenceDetails } from "../../../shared/sequences";
import { SmallChevronDownIcon } from "../../ui/icons";
import { reservesTracks, startsAtTitle, unreservedText, unreservedTitle } from "./editorWords";
import { StartContext } from "./navigatorTypes";
import styles from "./SequenceNavigator.module.css";
import { numberRanges, reservation } from "./sequenceFacts";

/**
 * The "Starts at" picker in the navigator's card: the sound's start label once
 * the draft is applied.
 *
 * In a file shared with other sounds, labels where sounds start are listed
 * first with their names.
 */
export function StartsAt({
  value,
  labels,
  missing,
  warn,
  busy,
  followed,
  selectRef,
  onChange,
}: {
  value: string;
  labels: string[];

  /**
   * missing: value isn't a label in the MML. warn: show it (not while a check
   * runs).
   */
  missing: boolean;
  warn: boolean;
  busy: boolean;
  followed: number;
  selectRef?: Ref<HTMLSelectElement>;
  onChange(name: string): void;
}) {
  const context = useContext(StartContext);
  const soundsAt = context?.soundsAt;
  const shared = Boolean(soundsAt?.size);
  const sounds = (name: string) =>
    name === value && context ? [context.soundName, ...(soundsAt?.get(name) ?? [])] : (soundsAt?.get(name) ?? []);
  const option = (name: string) => {
    const list = sounds(name);
    return (
      <option key={name} value={name}>
        {list.length
          ? `${name} (${list.slice(0, 2).join(", ")}${list.length > 2 ? ` +${list.length - 2}` : ""})`
          : name}
      </option>
    );
  };
  const starts = shared ? labels.filter(name => sounds(name).length) : [];
  const rest = shared ? labels.filter(name => !sounds(name).length) : labels;

  // key={followed} remounts to flash when a rename in the text was followed.
  return (
    <label
      key={followed}
      className={styles.startsAt}
      data-missing={warn || undefined}
      data-followed={followed > 0 || undefined}
      data-busy={busy || undefined}
      data-single={(labels.length <= 1 && !missing) || undefined}
      title={startsAtTitle(value, warn, labels.length > 1)}
    >
      <span className={styles.startsCaption}>Starts at</span>
      <span className={styles.picker}>
        <span className={styles.pickerValue}>{value || "No label"}</span>
        {warn && <span className={styles.missingTag}>missing</span>}
        <SmallChevronDownIcon className={styles.pickerChevron} />
        <select
          ref={selectRef}
          value={value}
          disabled={busy}
          onChange={event => onChange(event.target.value)}
          aria-label="Starts at"
        >
          {missing && (
            <option value={value} disabled>
              {value} (missing)
            </option>
          )}
          {shared ? (
            <>
              {starts.length > 0 && <optgroup label="Sound start labels">{starts.map(option)}</optgroup>}
              {rest.length > 0 && <optgroup label="Other labels">{rest.map(option)}</optgroup>}
            </>
          ) : (
            labels.map(option)
          )}
        </select>
      </span>
    </label>
  );
}

/**
 * The line under Starts at that names the tracks the sound reserves, like
 * "Reserves tracks 0 and 2". It follows the start label picked in the editor.
 * Its tooltip says where the reservation comes from.
 *
 * Tracks that the code opens without reserving them get a warning. The game
 * doesn't play them. The warning is for the applied start label only.
 */
export function ReservedLine({ details, label }: { details: SequenceDetails; label: string }) {
  const { tracks, hint } = reservation(details, label);
  const applied = label === (details.entryLabel ?? "");
  const unreserved = applied ? (details.unreservedTracks ?? []) : [];

  return (
    <>
      <p className={styles.reserves} title={hint}>
        {reservesTracks(tracks.length, numberRanges(tracks))}
      </p>
      {unreserved.length > 0 && (
        <p className={styles.unreserved} title={unreservedTitle(numberRanges(unreserved))}>
          {unreservedText(unreserved.length)}
        </p>
      )}
    </>
  );
}

/** Shimmering navigator while the sequence opens, or the error if it can't. */
export function NavigatorPlaceholder({ error }: { error?: string }) {
  return (
    <div className={styles.placeholder} role="status" aria-label={error ? undefined : "Loading…"}>
      {error ? (
        <p className={styles.empty}>{error}</p>
      ) : (
        <>
          <div className={styles.placeholderCard}>
            <span style={{ width: "62%" }} />
            <span style={{ width: "44%" }} />
          </div>
          {[38, 72, 54, 80, 64, 70, 58].map((width, i) => (
            <span key={i} style={{ width: `${width}%` }} />
          ))}
        </>
      )}
    </div>
  );
}
