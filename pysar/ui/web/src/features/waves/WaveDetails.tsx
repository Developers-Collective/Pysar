// The selected wave's Details in the right sidebar. The waveform comes
// first, and a click on it plays the wave. The wave's actions, its facts and
// what plays it follow.

import type { ArchiveWave, WaveRow } from "../../../shared/waves";
import { SETTLE_MS, useHostFetch } from "../../core/useHostFetch";
import { count } from "../../core/wording/words";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import buttons from "../../ui/Button.module.css";
import view from "../../ui/details/Details.module.css";
import { Fact } from "../../ui/itemViews/ListDetailParts";
import { ErrorDetails } from "../../ui/notify/ErrorDetails";
import { EncodingPicker } from "../details/EncodingPicker";
import type { WaveActions } from "./useWaveActions";
import type { WaveDeletion } from "./useWaveDeletion";
import type { WavePlayback } from "./useWavePlayback";
import styles from "./WaveDetails.module.css";
import { Waveform } from "./WaveOverview";
import { Instruments, WaveSounds } from "./WaveUses";
import { getWave } from "./wavesHost";
import { archiveShortLabel, archiveTitle, formatAudio, formatLoop, formatSize, waveKey } from "./wavesModel";
import {
  bytes,
  DELETE_TITLE,
  DELETE_WAVE,
  EXPORT_WAV,
  NOTHING_PLAYS,
  READ_ONLY_TITLE,
  REPLACE_AUDIO,
  replaceTitle,
  SELECT_WAVE,
  SIZE_HINT,
  sampleSpan,
  showFailed,
  WAVE_GONE,
  waveKicker,
  waveTitle,
} from "./wavesWords";

/** What the wave's Details needs: the selected wave and what acts on it. */
export interface WaveInspectorProps {
  archive: ArchiveTab;

  /** The selected wave's key, or null with no wave selected. */
  selected: string | null;
  playback: WavePlayback;
  actions: WaveActions;
  deletion: WaveDeletion;
}

/**
 * The selected wave's Details. The previous wave's details stay, dimmed,
 * while those of a newly selected wave load.
 */
export function WaveInspector({ archive, selected, playback, actions, deletion }: WaveInspectorProps) {
  const place = selected === null ? null : selected.split("/").map(Number);
  const details = useHostFetch<ArchiveWave | null>(
    selected === null ? null : `${archive.id}/${selected}`,
    String(archive.editRevision),
    () => (place ? getWave(archive.id, place[0]!, place[1]!) : Promise.resolve(null)),
    { settle: SETTLE_MS, keep: true },
  );
  const wave = details.value;

  return (
    <div className={`${view.inspector} ${styles.inspector}`} aria-busy={details.loading || details.stale || undefined}>
      {wave ? (
        <WaveDetails
          archive={archive}
          wave={wave}
          playback={playback}
          actions={actions}
          deletion={deletion}
          stale={details.stale}
        />
      ) : details.error ? (
        <p className={styles.status} data-error="" role="alert">
          {showFailed(details.error)}
        </p>
      ) : (
        <p className={styles.aside} role="status">
          {selected === null ? SELECT_WAVE : wave === null ? WAVE_GONE : "Loading…"}
        </p>
      )}
    </div>
  );
}

interface WaveDetailsProps extends Omit<WaveInspectorProps, "selected"> {
  wave: ArchiveWave;

  /** Whether wave is the previous selection's while the new one loads. */
  stale: boolean;
}

function WaveDetails({ archive, wave, playback, actions, deletion, stale }: WaveDetailsProps) {
  const { row } = wave;
  const key = waveKey(row);
  const busy = actions.busy || stale;
  const note = actions.note?.key === key ? actions.note : null;
  const cantDelete = deletion.problem(row);

  return (
    <>
      <div className={styles.head}>
        <h2 className={styles.name} data-unnamed={!row.name || undefined}>
          {waveTitle(row.name, row.index)}
        </h2>
        {row.codec && (
          <span className={styles.codec}>
            <EncodingPicker
              key={`${archive.id}/${key}`}
              archiveId={archive.id}
              source={{ waveArchive: row.archive, waveIndex: row.index }}
              codec={row.codec}
              disabled={archive.readOnly || busy}
              onBeforeChange={() => playback.stop()}
            />
          </span>
        )}
      </div>
      <p className={styles.kicker} title={archiveTitle(wave.archive)}>
        {waveKicker(wave, archiveShortLabel(wave.archive))}
      </p>
      <Waveform archiveId={archive.id} wave={wave} playback={playback} />
      <div className={styles.actions}>
        <button type="button" className={buttons.button} disabled={busy} onClick={() => actions.exportWave(row)}>
          {EXPORT_WAV}
        </button>
        <button
          type="button"
          className={buttons.button}
          disabled={busy || archive.readOnly}
          title={archive.readOnly ? READ_ONLY_TITLE : replaceTitle(row.codec)}
          onClick={() => actions.replaceWave(row)}
        >
          {REPLACE_AUDIO}
        </button>
        <button
          type="button"
          className={buttons.button}
          disabled={busy || cantDelete !== null}
          title={cantDelete ?? DELETE_TITLE}
          onClick={() => deletion.run(row)}
        >
          {DELETE_WAVE}
        </button>
      </div>
      {note && (
        <div className={styles.status} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>
          <p>{note.text}</p>
          {note.error && <ErrorDetails details={note.details} />}
        </div>
      )}
      <WaveFacts row={row} />
      {/* Keyed by wave so another wave starts with its Show all unpressed */}
      <Instruments key={`instruments/${key}`} archive={archive} wave={wave} />
      <WaveSounds key={`sounds/${key}`} archive={archive} sounds={wave.sounds} />
      {!wave.instruments.length && !wave.sounds.length && <p className={styles.aside}>{NOTHING_PLAYS}</p>}
    </>
  );
}

/**
 * The wave's facts on the label column, like the other inspectors'. An
 * unreadable wave shows why in place of its audio facts.
 */
function WaveFacts({ row }: { row: WaveRow }) {
  return (
    <section className={styles.section} aria-label="Facts">
      <dl className={view.list}>
        {row.error ? (
          <Fact label="Status">
            <span className={styles.unreadable}>{row.error}</span>
          </Fact>
        ) : (
          <>
            <Fact label="Audio">{formatAudio(row)}</Fact>
            <Fact label="Samples">{count(row.samples)}</Fact>
            <Fact label="Loop" hint={row.loop ? sampleSpan(row.loop[0], row.loop[1]) : undefined}>
              {row.loop ? formatLoop(row) : <span className={styles.aside}>Plays once</span>}
            </Fact>
          </>
        )}
        <Fact label="Size" hint={SIZE_HINT}>
          {formatSize(row.size)} <span className={styles.aside}>{bytes(row.size)}</span>
        </Fact>
      </dl>
    </section>
  );
}
