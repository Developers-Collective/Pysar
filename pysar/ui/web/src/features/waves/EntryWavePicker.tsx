import type { ReactElement } from "react";
import type { EntryWave } from "../../../shared/waveSoundData";
import type { WaveList } from "../../../shared/waves";
import styles from "./WaveSoundData.module.css";
import { entryWaveFromKey, entryWaveKey } from "./wsdModel";
import { wsdSourceLabel, wsdWords } from "./wsdWords";

interface EntryWavePickerProps {
  list: WaveList | null | undefined;
  value: EntryWave | null;
  disabled?: boolean;
  onChange(wave: EntryWave | null): void;
}

/** Choose an existing sample by wave archive and index. */
export function EntryWavePicker({ list, value, disabled, onChange }: EntryWavePickerProps): ReactElement {
  const present = list?.waves.some(wave => entryWaveKey(wave) === entryWaveKey(value));

  return (
    <select
      className={styles.select}
      aria-label="Source wave"
      value={entryWaveKey(value)}
      disabled={disabled || !list}
      onChange={event => onChange(entryWaveFromKey(event.target.value))}
    >
      <option value="" disabled>
        {wsdWords.chooseWave}
      </option>
      {value && !present && (
        <option value={entryWaveKey(value)} disabled>
          {wsdSourceLabel(value.archive, value.index)}
        </option>
      )}
      {list?.archives.map(archive => (
        <optgroup key={archive.index} label={archive.label}>
          {list.waves
            .filter(wave => wave.archive === archive.index)
            .map(wave => (
              <option key={wave.index} value={entryWaveKey(wave)} disabled={Boolean(wave.error)}>
                {wsdSourceLabel(wave.archive, wave.index, wave.name)}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}
