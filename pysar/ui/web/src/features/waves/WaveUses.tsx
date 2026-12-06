// What plays the selected wave, in its Details: the programs of banks that
// play it and the wave sounds that play it directly.

import { useRef, useState } from "react";
import type { ArchiveWave, WaveInstrumentUse, WaveSoundUse } from "../../../shared/waves";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewActions } from "../../core/workspace/viewActions";
import buttons from "../../ui/Button.module.css";
import list from "../../ui/itemViews/ListDetail.module.css";
import { moveBetweenRows, SectionHeading, TypePill, useShowSound } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import styles from "./WaveDetails.module.css";
import { banksQuery, regionLabel, soundsQuery } from "./wavesModel";
import {
  groupCopyTitle,
  INSTRUMENTS_HINT,
  NO_SEQUENCE_SOUND,
  programLabel,
  SHOW_SOUNDS,
  searchTitle,
  showAll,
  UNNAMED_BANKS,
  WAVE_SOUNDS_HINT,
} from "./wavesWords";

// How many instruments or wave sounds a section lists before its "Show all"
// button.
const USES_SHOWN = 40;

const SMALL_BUTTON = `${buttons.button} ${buttons.sm}`;

/**
 * The bank programs that play the wave, with their keys. The section's Show
 * sounds button searches the sound list for the sequences that use those
 * banks.
 */
export function Instruments({ archive, wave }: { archive: ArchiveTab; wave: ArchiveWave }) {
  const actions = useViewActions();
  const [all, setAll] = useState(false);
  const instruments = wave.instruments;
  if (!instruments.length) {
    return null;
  }

  const query = banksQuery(wave.banks.map(bank => bank.name));
  const sounds = wave.banks.reduce((sum, bank) => sum + (bank.name ? bank.sounds : 0), 0);
  const shown = all ? instruments : instruments.slice(0, USES_SHOWN);

  return (
    <section className={styles.section} aria-label="Instruments">
      <SectionHeading
        title="Instruments"
        count={instruments.length}
        hint={INSTRUMENTS_HINT}
        actions={
          <button
            type="button"
            className={SMALL_BUTTON}
            disabled={!query || !sounds}
            title={!query ? UNNAMED_BANKS : !sounds ? NO_SEQUENCE_SOUND : searchTitle(query)}
            onClick={() => actions.showSounds(archive.id, query)}
          >
            {SHOW_SOUNDS}
          </button>
        }
      />
      <ul className={panel.card}>
        {shown.map(use => (
          <li key={`${use.bankId}/${use.program}/${use.group ?? ""}`} className={panel.cardRow}>
            <InstrumentRow use={use} />
          </li>
        ))}
      </ul>
      {!all && instruments.length > shown.length && (
        <button type="button" className={styles.showAll} onClick={() => setAll(true)}>
          {showAll(instruments.length)}
        </button>
      )}
    </section>
  );
}

function InstrumentRow({ use }: { use: WaveInstrumentUse }) {
  return (
    <div className={styles.useRow}>
      <span className={styles.useBank}>{use.bank}</span>
      <span className={styles.useProgram}>{programLabel(use.program)}</span>
      <span className={styles.useKeys}>{use.regions.map(regionLabel).join(", ")}</span>
      {use.group && (
        <span className={styles.tag} title={groupCopyTitle(use.group)}>
          {use.group}
        </span>
      )}
    </div>
  );
}

/**
 * The wave sounds that play the wave. A row opens its sound in the sound
 * list. The section's Show sounds button searches the list for all of them.
 */
export function WaveSounds({ archive, sounds }: { archive: ArchiveTab; sounds: WaveSoundUse[] }) {
  const showSound = useShowSound(archive.id);
  const actions = useViewActions();
  const rows = useRef<HTMLUListElement>(null);
  const [all, setAll] = useState(false);
  if (!sounds.length) {
    return null;
  }

  const query = soundsQuery(sounds.map(sound => sound.soundId));
  const shown = all ? sounds : sounds.slice(0, USES_SHOWN);

  return (
    <section className={styles.section} aria-label="Wave sounds">
      <SectionHeading
        title="Wave sounds"
        count={sounds.length}
        hint={WAVE_SOUNDS_HINT}
        actions={
          <button type="button" className={SMALL_BUTTON} onClick={() => actions.showSounds(archive.id, query)}>
            {SHOW_SOUNDS}
          </button>
        }
      />
      <ul ref={rows} className={panel.card} onKeyDown={event => moveBetweenRows(event, rows.current, "[data-row]")}>
        {shown.map(sound => (
          <li key={sound.soundId} className={panel.cardRow}>
            <button
              type="button"
              className={`${panel.rowButton} ${list.soundRow}`}
              disabled={!showSound}
              data-row=""
              onClick={() => showSound?.(sound.soundId)}
            >
              <span className={list.soundId}>{sound.soundId}</span>
              <TypePill type={sound.type} />
              <span className={list.soundText}>{sound.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {!all && sounds.length > shown.length && (
        <button type="button" className={styles.showAll} onClick={() => setAll(true)}>
          {showAll(sounds.length)}
        </button>
      )}
    </section>
  );
}
