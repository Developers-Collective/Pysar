import { type ReactElement, useId, useState } from "react";
import type { EntryPatch, WaveSoundDataDetail, WaveSoundDataEntry } from "../../../shared/waveSoundData";
import type { WaveList } from "../../../shared/waves";
import view from "../../ui/details/Details.module.css";
import { FormActions } from "../details/SoundSettingsFields";
import { Row } from "../details/wave/WaveFields";
import { EntryWavePicker } from "./EntryWavePicker";
import styles from "./WaveSoundData.module.css";
import { type EntryField, entryWaveKey } from "./wsdModel";
import {
  entryDraft,
  entrySettingsPatch,
  entrySlider,
  envelopeFields,
  noteFields,
  soundFields,
} from "./wsdSettingsModel";
import { wsdWords } from "./wsdWords";

interface WsdEntrySettingsProps {
  detail: WaveSoundDataDetail;
  entry: WaveSoundDataEntry;
  waves: WaveList | null | undefined;
  disabled: boolean;
  onSave(patch: EntryPatch): void;
}

/** Edit an entry's source and playback settings with Apply and Reset. */
export function WsdEntrySettings({ detail, entry, waves, disabled, onSave }: WsdEntrySettingsProps): ReactElement {
  const id = useId();
  const baseline = entryDraft(entry.settings);
  const [draft, setDraft] = useState(baseline);
  const [wave, setWave] = useState(entry.wave);
  const [error, setError] = useState("");
  const waveChanged = Boolean(wave && entryWaveKey(wave) !== entryWaveKey(entry.wave));
  const changed = waveChanged || Object.keys(baseline).some(key => draft[key] !== baseline[key]);

  function reset(): void {
    setDraft(baseline);
    setWave(entry.wave);
    setError("");
  }

  function apply(): void {
    if (disabled || !changed) {
      return;
    }

    const result = entrySettingsPatch(draft, baseline, detail.stored);
    if ("error" in result) {
      setError(result.error);
      return;
    }

    setError("");
    onSave({ ...result.patch, ...(waveChanged && wave ? { wave } : {}) });
  }

  function row(field: EntryField, slider: boolean): ReactElement {
    return (
      <Row
        key={field.key}
        spec={field}
        draft={draft}
        baseline={baseline}
        set={(key, value) => setDraft(old => ({ ...old, [key]: value }))}
        busy={disabled}
        locked={!detail.stored.includes(field.key)}
        lockedHint={wsdWords.unstored}
        slider={slider ? entrySlider(field) : undefined}
      />
    );
  }

  return (
    <form
      id={id}
      className={view.settings}
      aria-label="Edit entry"
      noValidate
      onSubmit={event => {
        event.preventDefault();
        apply();
      }}
    >
      <section className={view.section}>
        <h4 className={view.heading}>Source</h4>
        <label className={styles.source} title={!entry.canBind ? wsdWords.complex : wsdWords.entryWave}>
          <span>Wave</span>
          <EntryWavePicker list={waves} value={wave} onChange={setWave} disabled={disabled || !entry.canBind} />
        </label>
      </section>
      {entry.settings && (
        <>
          <section className={view.section}>
            <h4 className={view.heading}>Sound</h4>
            {soundFields.map(field => row(field, true))}
          </section>
          <section className={view.section}>
            <h4 className={view.heading}>Envelope</h4>
            {envelopeFields.map(field => row(field, true))}
          </section>
          <details>
            <summary>Note</summary>
            {noteFields.map(field => row(field, false))}
          </details>
        </>
      )}
      <FormActions form={{ id, changed, busy: changed && disabled, error, message: "", reset }} kind="wave" />
    </form>
  );
}
