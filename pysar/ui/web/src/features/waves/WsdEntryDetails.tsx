import type { ReactElement } from "react";
import type { EntryPatch, WaveSoundDataDetail, WaveSoundDataEntry } from "../../../shared/waveSoundData";
import type { WaveList } from "../../../shared/waves";
import view from "../../ui/details/Details.module.css";
import list from "../../ui/itemViews/ListDetail.module.css";
import { TypePill, useShowSound } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import type { WavePlayback } from "./useWavePlayback";
import styles from "./WaveSoundData.module.css";
import { WsdEntrySettings } from "./WsdEntrySettings";
import { WsdSourcePreview } from "./WsdSourcePreview";
import { wsdEntryLabel, wsdWords } from "./wsdWords";

interface WsdEntryDetailsProps {
  archiveId: string;
  detail: WaveSoundDataDetail;
  entry: WaveSoundDataEntry;
  waves: WaveList | null | undefined;
  disabled: boolean;
  playback: WavePlayback;
  onSave(patch: EntryPatch): void;
}

/** Preview and edit an entry, with links to the sounds sharing it. */
export function WsdEntryDetails(props: WsdEntryDetailsProps): ReactElement {
  const { entry, detail, playback } = props;
  const showSound = useShowSound(props.archiveId);

  return (
    <section className={`${view.inspector} ${styles.details}`}>
      <header className={view.header}>
        <h3 className={view.name}>{wsdEntryLabel(entry.index)}</h3>
      </header>
      {entry.error && <p role="alert">{entry.error}</p>}
      <WsdSourcePreview
        archiveId={props.archiveId}
        revision={detail.editRevision}
        source={entry.wave}
        playback={playback}
      />
      <WsdEntrySettings
        detail={detail}
        entry={entry}
        waves={props.waves}
        disabled={props.disabled}
        onSave={props.onSave}
      />
      {entry.users.length > 0 && (
        <section className={view.section} aria-label="Sounds" title={wsdWords.shared}>
          <h4 className={view.heading}>Sounds</h4>
          <ul className={panel.card}>
            {entry.users.map(sound => (
              <li key={sound.id} className={panel.cardRow}>
                <button
                  type="button"
                  className={`${panel.rowButton} ${list.soundRow}`}
                  disabled={!showSound}
                  onClick={() => showSound?.(sound.id)}
                >
                  <span className={list.soundId}>{sound.id}</span>
                  <TypePill type="WAVE" />
                  <span className={list.soundText}>{sound.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
