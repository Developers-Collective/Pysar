import { useId } from "react";
import type { BankRegion, BankWave, BankWaveChoice } from "../../../shared/banks";
import buttons from "../../ui/Button.module.css";
import styles from "./BankInspector.module.css";
import type { BankCommands } from "./bankInspectorModel";
import { shared } from "./banksModel";
import { REPLACE_WAVE_TITLE, replaceWaveButtonLabel } from "./banksWords";
import { SettingsGroup } from "./SettingsGroup";
import { WavePicker } from "./WavePicker";

const SMALL = `${buttons.button} ${buttons.sm}`;

/**
 * The picked regions' source: the Wave picker with the wave they play, and
 * the buttons that give them other audio. Add WAV imports a file as a new
 * wave for the regions. Replace updates the wave's stored audio for every
 * region and sound that plays it.
 */
export function RegionTools({
  regions,
  commands,
  choices,
  waves,
}: {
  regions: BankRegion[];
  commands: BankCommands;
  choices: BankWaveChoice[] | null;
  waves: ReadonlyMap<number, BankWave>;
}) {
  const labelId = useId();
  const wave = shared(regions.map(region => region.wave));
  const played = wave === undefined ? undefined : waves.get(wave);

  return (
    <SettingsGroup name="Source">
      <div className={styles.field}>
        <span id={labelId}>Wave</span>
        <WavePicker labelId={labelId} wave={wave} choices={choices} waves={waves} onPick={commands.setWave} />
      </div>
      <div className={styles.buttons}>
        <button type="button" className={SMALL} onClick={commands.importWave}>
          Add WAV…
        </button>
        {played?.kind === "wave" && played.waveArchive && played.index !== null && (
          <button
            type="button"
            className={SMALL}
            title={REPLACE_WAVE_TITLE}
            onClick={() => commands.replaceAudio(played)}
          >
            {replaceWaveButtonLabel(played.index)}
          </button>
        )}
      </div>
    </SettingsGroup>
  );
}
