import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ArchiveWave, WaveInstrumentUse, WavePreview, WaveSoundUse } from "../../shared/waves";
import { PlayIcon, StopIcon } from "../icons";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { moveBetweenRows, SectionHeading, TypePill, useShowSound } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import { Fact, Facts } from "./ListDetailParts";
import list from "./ListDetail.module.css";
import { useViewActions } from "./viewActions";
import type { WavePlayer } from "./wavePlayer";
import { archiveTitle, banksQuery, formatChannels, formatLength, formatLoop, formatSeconds, formatSize, peakPath, playheadAt, regionLabel,
  soundsQuery, waveKey, xOf } from "./wavesModel";
import styles from "./WavesView.module.css";

// The selected wave's details in the Waves view (WavesView.tsx). Covers the waveform and
// playback, the wave's facts and users, and WAV export and replace.

// viewBox height of the waveform. CSS stretches it to the real height.
const HEIGHT = 64;
// Instruments or sounds shown before Show All
const USES_SHOWN = 40;

export interface WaveDetailsProps {
  archive: ArchiveTab;
  wave: ArchiveWave;
  player: WavePlayer;
  onToggle(): void;
  onExport(): void;
  onReplace(): void;
  /** An export or replace is running */
  busy: boolean;
  /** Result of the last export or replace */
  note: { text: string; error: boolean } | null;
}

export function WaveDetails({ archive, wave, player, onToggle, onExport, onReplace, busy, note }: WaveDetailsProps) {
  const { row } = wave;
  const key = waveKey(row);
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const active = state.documentId === archive.id && state.key === key && state.status !== "idle";
  const rate = row.sampleRate;
  const loop = loopOf(wave);
  const unreadable = Boolean(row.error);
  const title = row.name ?? `Wave ${row.index}`;
  const looping = state.playback?.limit;

  return <>
    <div className={list.detailsHead}>
      <h2 className={`${list.detailsName} ${row.name ? "" : list.unnamed}`}>{title}</h2>
      {row.codec && <span className={styles.codec}>{row.codec.replaceAll("-", "‑")}</span>}
    </div>
    <p className={styles.kicker} title={archiveTitle(wave.archive)}>
      <span>Wave {row.index} of {wave.archive.label}</span>
      {wave.archive.count !== null && <span className={styles.muted}>· {wave.archive.count.toLocaleString("en-US")} {wave.archive.count === 1 ? "wave" : "waves"}</span>}
    </p>

    <PlayingOverview wave={wave} player={player} documentId={archive.id} />
    <Ruler wave={wave} />
    <div className={styles.transport}>
      <button type="button" className={styles.playButton} disabled={unreadable} onClick={onToggle}
        aria-label={active ? `Stop ${title}` : `Play ${title}`} title={unreadable ? row.error : active ? "Stop (Space)" : "Play wave (Space)"}>
        {active ? <StopIcon /> : <PlayIcon />}</button>
      <Clock wave={wave} player={player} documentId={archive.id} />
      {loop && <span className={styles.playNote}>Loops until stopped{looping && active ? `, ${Math.round(looping)} s at most` : ""}</span>}
    </div>

    <Facts label="Facts">
      <Fact label="Encoding">{unreadable ? <span className={styles.unreadable}>{row.error}</span> : row.codec}</Fact>
      <Fact label="Channels">{formatChannels(row.channels)}</Fact>
      <Fact label="Sample rate">{rate > 0 ? `${rate.toLocaleString("en-US")} Hz` : "—"}</Fact>
      <Fact label="Length">{formatLength(row)}<span className={list.aside}>{row.samples.toLocaleString("en-US")} samples</span></Fact>
      <Fact label="Loop" hint={row.loop ? "From the first sample of its loop to the one after its last" : undefined}>
        {row.loop ? <>{formatLoop(row)}<span className={list.aside}>samples {row.loop[0].toLocaleString("en-US")}–{row.loop[1].toLocaleString("en-US")}</span></>
          : <span className={list.aside}>Plays once</span>}</Fact>
      <Fact label="Size" hint="As its wave archive stores it">{formatSize(row.size)}<span className={list.aside}>{row.size.toLocaleString("en-US")} bytes</span></Fact>
      <Fact label="Wave archive" hint={archiveTitle(wave.archive)}>{wave.archive.label}<span className={list.aside}>#{wave.archive.index}</span></Fact>
      {wave.version && <Fact label="File">{wave.extension} {wave.version}</Fact>}
    </Facts>

    {/* Keyed by wave so Show All resets for a new wave */}
    <Instruments key={`instruments/${key}`} archive={archive} wave={wave} />
    <WaveSounds key={`sounds/${key}`} archive={archive} sounds={wave.sounds} />
    {!wave.instruments.length && !wave.sounds.length && <p className={`${list.aside} ${styles.nothingPlays}`}>
      No instruments or sounds use this wave.</p>}

    <div className={styles.actions}>
      <button type="button" className={panel.button} disabled={busy} onClick={onExport}>Export as WAV…</button>
      <button type="button" className={panel.button} disabled={busy || archive.readOnly} onClick={onReplace}
        title={archive.readOnly ? "The archive opens read-only for now, so its waves can't be replaced yet"
          : `Give it the audio of a WAV file, encoded as ${row.codec || "it was"}, as one edit that Undo takes back`}>Replace with a WAV…</button>
    </div>
    {note && <p className={list.status} data-error={note.error || undefined} role={note.error ? "alert" : "status"}>{note.text}</p>}
  </>;
}

/** Loop in seconds, null without one */
function loopOf(wave: ArchiveWave): { start: number; end: number } | null {
  const { loop, sampleRate: rate } = wave.row;
  return loop && rate > 0 ? { start: loop[0] / rate, end: loop[1] / rate } : null;
}

// The playhead changes every frame while the wave plays. Only the two components below read
// it. The rest of the details doesn't re-render per frame.

/** Playhead position in seconds, updated each frame while this wave plays. null otherwise. */
function useWavePosition(player: WavePlayer, documentId: string, wave: ArchiveWave): number | null {
  const elapsed = useWaveElapsed(player, documentId, waveKey(wave.row));
  return elapsed === null ? null : playheadAt(elapsed, wave.duration, loopOf(wave));
}

function PlayingOverview({ wave, player, documentId }: { wave: ArchiveWave; player: WavePlayer; documentId: string }) {
  return <WaveOverview wave={wave} position={useWavePosition(player, documentId, wave)} />;
}

function Clock({ wave, player, documentId }: { wave: ArchiveWave; player: WavePlayer; documentId: string }) {
  const position = useWavePosition(player, documentId, wave);
  return <span className={styles.clock}><strong>{formatSeconds(position ?? 0)}</strong> / {formatSeconds(wave.duration)}</span>;
}

/** Seconds played by the page's clock, updated each frame while this wave plays. null
    otherwise. */
function useWaveElapsed(player: WavePlayer, documentId: string, key: string): number | null {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const playing = state.status === "playing" && state.documentId === documentId && state.key === key;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      setElapsed(player.elapsed());
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [playing, player]);
  return playing ? elapsed : null;
}

/** Peak bars with the loop shaded. While it plays, the part already heard is brighter and the
    playhead shows at position (seconds). */
export function WaveOverview({ wave, position }: { wave: WavePreview; position: number | null }) {
  const clip = useId();
  const peaks = wave.peaks;
  const bars = useMemo(() => peaks ? peakPath(peaks, HEIGHT) : "", [peaks]);
  const width = peaks ? Math.min(peaks.min.length, peaks.max.length) : 0;
  if (!peaks || !width) {
    return <div className={styles.overview} data-empty="">{wave.row.error ? "The wave can't be read" : "The wave has no samples"}</div>;
  }
  const { samples, sampleRate: rate, loop } = wave.row;
  const at = (sample: number) => xOf(sample, samples, width);
  const head = position === null || rate <= 0 ? null : at(position * rate);
  const label = loop && rate > 0 ? `Waveform, looping from ${formatSeconds(loop[0] / rate)} to ${formatSeconds(loop[1] / rate)}` : "Waveform";
  return <div className={styles.overview}>
    <svg viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={label}>
      {loop && <rect className={styles.loopRegion} x={at(loop[0])} y={0} width={Math.max(0.5, at(loop[1]) - at(loop[0]))} height={HEIGHT} />}
      <path className={styles.middle} d={`M0 ${HEIGHT / 2}H${width}`} />
      <path className={styles.peaks} d={bars} data-ahead={head !== null || undefined} />
      {head !== null && <>
        <clipPath id={clip}><rect x={0} y={0} width={head} height={HEIGHT} /></clipPath>
        <path className={styles.peaks} d={bars} clipPath={`url(#${clip})`} />
      </>}
      {loop && <path className={styles.loopEdge} d={`M${at(loop[0])} 0V${HEIGHT}M${Math.min(width - 0.5, at(loop[1]))} 0V${HEIGHT}`} />}
      {head !== null && <path className={styles.playhead} d={`M${head} 0V${HEIGHT}`} />}
    </svg>
  </div>;
}

/** Time labels under the waveform: start, loop start where it fits, and end */
function Ruler({ wave }: { wave: ArchiveWave }) {
  const { loop, samples, sampleRate: rate } = wave.row;
  const share = loop && samples > 0 ? loop[0] / samples : null;
  const named = share !== null && share > 0.14 && share < 0.86;
  return <div className={styles.ruler} aria-hidden="true">
    <span>0:00</span>
    {named && <span className={styles.loopMark} style={{ left: `${share * 100}%` }}>{formatSeconds(loop![0] / rate)}</span>}
    <span>{formatSeconds(wave.duration)}</span>
  </div>;
}

/** Bank programs that play the wave, with their keys. Show Their Sounds searches the sound list
    for the sequences that use those banks. */
function Instruments({ archive, wave }: { archive: ArchiveTab; wave: ArchiveWave }) {
  const actions = useViewActions();
  const [all, setAll] = useState(false);
  const instruments = wave.instruments;
  if (!instruments.length) return null;
  const query = banksQuery(wave.banks.map(bank => bank.name));
  const sounds = wave.banks.reduce((sum, bank) => sum + (bank.name ? bank.sounds : 0), 0);
  const shown = all ? instruments : instruments.slice(0, USES_SHOWN);
  return <section className={list.section} aria-label="Instruments">
    <SectionHeading title="Instruments" count={instruments.length} hint="The programs of banks that play it, with the keys they play it on"
      actions={<button type="button" className={panel.button} data-small="" disabled={!query || !sounds}
        title={!query ? "Only banks with names can be searched for" : !sounds ? "No sequence sound plays these banks"
          : `The sound list, searched for ${query}: the sequence sounds that play these banks`}
        onClick={() => actions.showSounds(archive.id, query)}>Show sounds</button>} />
    <ul className={panel.card}>
      {shown.map(use => <li key={`${use.bankId}/${use.program}/${use.group ?? ""}`} className={panel.cardRow}><InstrumentRow use={use} /></li>)}
    </ul>
    {!all && instruments.length > shown.length && <button type="button" className={styles.showAll} onClick={() => setAll(true)}>
      Show all {instruments.length.toLocaleString("en-US")}</button>}
  </section>;
}

function InstrumentRow({ use }: { use: WaveInstrumentUse }) {
  return <div className={styles.useRow}>
    <span className={styles.useBank}>{use.bank}</span>
    <span className={styles.useProgram}>Program {use.program}</span>
    <span className={styles.useKeys}>{use.regions.map(regionLabel).join(", ")}</span>
    {use.group && <span className={styles.tag} title={`The copy of the bank's file that ${use.group} loads in place of it`}>{use.group}</span>}
  </div>;
}

/** Wave sounds that play the wave. Show Its Sounds searches the sound list for all of them. */
function WaveSounds({ archive, sounds }: { archive: ArchiveTab; sounds: WaveSoundUse[] }) {
  const showSound = useShowSound(archive.id);
  const actions = useViewActions();
  const rows = useRef<HTMLUListElement>(null);
  const [all, setAll] = useState(false);
  if (!sounds.length) return null;
  const query = soundsQuery(sounds.map(sound => sound.soundId));
  const shown = all ? sounds : sounds.slice(0, USES_SHOWN);
  return <section className={list.section} aria-label="Wave sounds">
    <SectionHeading title="Wave sounds" count={sounds.length} hint="The wave sounds that play it, by the first note of their entry"
      actions={<button type="button" className={panel.button} data-small=""
        onClick={() => actions.showSounds(archive.id, query)}>Show sounds</button>} />
    <ul ref={rows} className={panel.card} onKeyDown={event => moveBetweenRows(event, rows.current, "[data-row]")}>
      {shown.map(sound => <li key={sound.soundId} className={panel.cardRow}>
        <button type="button" className={`${panel.rowButton} ${list.soundRow}`} disabled={!showSound} data-row=""
          onClick={() => showSound?.(sound.soundId)}>
          <span className={list.soundId}>{sound.soundId}</span>
          <TypePill type={sound.type} />
          <span className={list.soundText}>{sound.name}</span>
        </button>
      </li>)}
    </ul>
    {!all && sounds.length > shown.length && <button type="button" className={styles.showAll} onClick={() => setAll(true)}>
      Show all {sounds.length.toLocaleString("en-US")}</button>}
  </section>;
}
