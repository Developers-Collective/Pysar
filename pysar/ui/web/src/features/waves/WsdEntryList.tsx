import { type ReactElement, useRef } from "react";
import type { WaveSoundDataDetail } from "../../../shared/waveSoundData";
import buttons from "../../ui/Button.module.css";
import { moveBetweenRows } from "../../ui/panel/PanelParts";
import styles from "./WaveSoundData.module.css";
import { wsdWaveLabel } from "./wsdWords";

interface WsdEntryListProps {
  detail: WaveSoundDataDetail | null;
  selected: number | null;
  disabled: boolean;
  addReason?: string;
  onSelect(entry: number): void;
  onAdd(): void;
  onImport(): void;
}

/** WSD entries, with controls to add an existing or imported wave. */
export function WsdEntryList(props: WsdEntryListProps): ReactElement {
  const rows = useRef<HTMLDivElement>(null);
  const { detail, disabled } = props;

  return (
    <>
      <div className={styles.tools}>
        <button
          type="button"
          className={buttons.button}
          disabled={disabled || Boolean(props.addReason)}
          title={props.addReason}
          onClick={props.onAdd}
        >
          Add entry…
        </button>
        <button type="button" className={buttons.button} disabled={disabled} onClick={props.onImport}>
          Import audio…
        </button>
      </div>
      {Boolean(detail?.entries.length) && (
        <div
          ref={rows}
          className={styles.entries}
          role="listbox"
          aria-label="Entries"
          onKeyDown={event => moveBetweenRows(event, rows.current, '[role="option"]')}
        >
          <div className={`${styles.entry} ${styles.columns}`} aria-hidden="true">
            <span>Entry</span>
            <span>Wave</span>
            <span>Sounds</span>
          </div>
          {detail?.entries.map(entry => (
            <div
              key={entry.index}
              role="option"
              className={styles.entry}
              aria-selected={props.selected === entry.index}
              tabIndex={props.selected === entry.index ? 0 : -1}
              onFocus={() => props.onSelect(entry.index)}
              onClick={event => event.currentTarget.focus()}
              title={entry.error ?? undefined}
            >
              <span>#{entry.index}</span>
              <span>{entry.wave ? wsdWaveLabel(entry.wave.archive, entry.wave.index) : "–"}</span>
              <span>{entry.users.map(sound => sound.name).join(", ") || "–"}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
