import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent,
  type ReactNode } from "react";
import type { ArchiveWave, WaveArchiveSummary, WaveList, WaveRow } from "../../shared/waves";
import { PlayIcon, StopIcon, ViewIcon, WarningIcon } from "../icons";
import { showError } from "../shell/ArchiveErrors";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { archiveCache } from "../shell/archiveCaches";
import { errorMessage } from "../common";
import { EmptyState, ViewHeader } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import { SoundPlayerContext } from "../sounds/playerContext";
import { keyTarget } from "../sounds/selectionModel";
import { DetailsPane } from "./ListDetailParts";
import { keptAnswers, SETTLE_MS, useHostFetch } from "./useHostFetch";
import layout from "./ListDetail.module.css";
import { WaveDetails } from "./WaveDetails";
import { WavePlayer } from "./wavePlayer";
import { archiveTitle, filterWaves, formatChannels, formatLength, formatLoop, formatRate, formatSize, usedBy, waveKey } from "./wavesModel";
import styles from "./WavesView.module.css";

// Waves view: every wave of the archive's wave archives (SWAR/RWAR/CWAR/FWAR and raw Wii
// waves) in one virtualized list. The host reads them from the archive headers
// (views/waves_view.py) and the list refetches after each edit. The selected wave shows in
// WaveDetails.tsx beside the list, or below it when the view is narrow.
//
// Playing a wave pauses the window's sound player. Playing a sound stops the wave.

export interface WavesViewProps { archive: ArchiveTab }

const ROW_HEIGHT = 30;
// The sticky heading row the rows scroll under
const HEADING_HEIGHT = 30;
const OVERSCAN = 8;

// Per-archive filter, selection and scroll position. Restored when the view comes back.
interface Kept { query: string; selected: string | null; scrollTop: number }
const kept = archiveCache<Kept>();
// Recent lists per archive, shown at once when the view comes back
const LISTS_KEPT = 6;
const lists = keptAnswers<WaveList | null>(LISTS_KEPT, list => Boolean(list));

// One wave player per window. Only one wave plays at a time across all archives.
let shared: WavePlayer | null = null;
const wavePlayer = () => shared ??= new WavePlayer(window.desktop);

interface Column {
  key: string;
  title: ReactNode;
  label: string;
  hint?: string;
  /** Grid template track */
  width: string;
  /** Minimum list width in px for the column to show. The least useful columns drop first. */
  from: number;
  end?: boolean;
  cell(row: WaveRow, archive: WaveArchiveSummary | undefined): ReactNode;
}

const COLUMNS: Column[] = [
  { key: "play", title: "", label: "Play", width: "34px", from: 0, cell: () => null },
  { key: "archive", title: "Wave archive", label: "Wave archive", hint: "The wave archive that holds it: its name, else the bank or the wave sounds that play from it",
    width: "minmax(96px, 1.15fr)", from: 0,
    cell: (_, archive) => archive && <span className={`${styles.text} ${archive.name ? "" : styles.muted}`} title={archiveTitle(archive)}>{archive.label}</span> },
  { key: "index", title: "#", label: "Index", hint: "Its index in its wave archive, which instruments and wave sounds play it by", width: "46px", from: 0, end: true,
    cell: row => <span className={styles.number}>{row.index}</span> },
  { key: "name", title: "Name", label: "Name", hint: "The wave sound that plays it", width: "minmax(96px, 1.3fr)", from: 430,
    cell: row => row.name ? <span className={styles.text} title={row.sounds > 1 ? `${row.name} and ${row.sounds - 1} more` : row.name}>{row.name}</span>
      : <span className={styles.muted}>—</span> },
  { key: "codec", title: "Encoding", label: "Encoding", hint: "Its sample format", width: "92px", from: 0,
    cell: row => row.error ? <span className={styles.unreadable} title={row.error}><WarningIcon />Unreadable</span> : row.codec },
  { key: "channels", title: "Channels", label: "Channels", width: "70px", from: 920, cell: row => formatChannels(row.channels) },
  { key: "rate", title: "Rate", label: "Sample rate", hint: "Its sample rate", width: "80px", from: 650, end: true, cell: row => formatRate(row.sampleRate) },
  { key: "length", title: "Length", label: "Length", width: "72px", from: 330, end: true, cell: row => formatLength(row) },
  { key: "loop", title: "Loop", label: "Loop", hint: "Where it loops, or — for a wave that plays once", width: "128px", from: 780, end: true,
    cell: row => row.loop ? formatLoop(row) : <span className={styles.muted}>—</span> },
  { key: "size", title: "Size", label: "Size", hint: "As its wave archive stores it", width: "72px", from: 1000, end: true, cell: row => formatSize(row.size) },
  { key: "used", title: "Used by", label: "Used by", hint: "How many instruments (programs of banks) and wave sounds play it", width: "minmax(92px, .9fr)", from: 540,
    cell: row => { const used = usedBy(row); return <span className={`${styles.text} ${used.unused ? styles.muted : ""}`} title={used.title}>{used.text}</span>; } },
];

export function WavesView({ archive }: WavesViewProps) {
  const headingId = `waves-${archive.id}`;
  const { list, error } = useWaveList(archive);
  const remembered = kept.get(archive.id);
  const [query, setQuery] = useState(remembered?.query ?? "");
  const [selected, setSelected] = useState<string | null>(remembered?.selected ?? null);
  const player = wavePlayer();
  const playback = useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const sounds = useContext(SoundPlayerContext);

  // Switching archives restores that archive's filter and selection
  const shownFor = useRef(archive.id);
  useLayoutEffect(() => {
    if (shownFor.current === archive.id) return;
    shownFor.current = archive.id;
    const again = kept.get(archive.id);
    setQuery(again?.query ?? "");
    setSelected(again?.selected ?? null);
  }, [archive.id]);
  useEffect(() => {
    const before = kept.get(archive.id);
    kept.set(archive.id, { query, selected, scrollTop: before?.scrollTop ?? 0 });
  }, [archive.id, query, selected]);

  const rows = useMemo(() => list ? filterWaves(list, query) : [], [list, query]);
  // Select the first wave once the list arrives. The details pane needs one.
  useEffect(() => {
    const first = list?.waves[0];
    if (first && selected === null) setSelected(waveKey(first));
  }, [list, selected]);

  // A sound starting in the window stops the wave. toggle() pauses the sound in the other
  // direction.
  useEffect(() => {
    if (!sounds) return;
    let before = sounds.getSnapshot().status;
    return sounds.subscribe(() => {
      const status = sounds.getSnapshot().status;
      if (status !== before && (status === "playing" || status === "loading") && player.getSnapshot().status !== "idle") player.stop();
      before = status;
    });
  }, [sounds, player]);
  // Stop this archive's wave when the view goes away
  useEffect(() => () => { if (player.getSnapshot().documentId === archive.id) player.stop(); }, [archive.id, player]);

  function toggle(row: WaveRow) {
    const key = waveKey(row);
    if (player.isPlaying(archive.id, key)) { player.stop(); return; }
    if (row.error) return;
    const status = sounds?.getSnapshot().status;
    if (sounds && (status === "playing" || status === "loading")) sounds.toggle();
    void player.play(archive.id, row.archive, row.index, key).then(failed => { if (failed) showError("Couldn't play the wave", failed); });
  }

  // The previous wave's details stay while the selected one's load
  const place = selected === null ? null : selected.split("/").map(Number);
  const details = useHostFetch<ArchiveWave | null>(selected === null ? null : `${archive.id}/${selected}`, String(archive.editRevision),
    () => place ? window.desktop.getWave(archive.id, place[0]!, place[1]!) : Promise.resolve(null), { settle: SETTLE_MS, keep: true });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ key: string; text: string; error: boolean } | null>(null);
  // An export or replace note belongs to the wave it was for
  useEffect(() => { setNote(null); }, [archive.id, selected]);

  async function exportWave(wave: ArchiveWave) {
    setBusy(true);
    setNote(null);
    try {
      await window.desktop.exportWave(archive.id, wave.row.archive, wave.row.index);
    } catch (reason) {
      showError("Couldn't export the wave", reason);
    } finally {
      setBusy(false);
    }
  }

  async function replaceWave(wave: ArchiveWave) {
    const key = waveKey(wave.row);
    if (player.isPlaying(archive.id, key)) player.stop();
    setBusy(true);
    setNote(null);
    try {
      const result = await window.desktop.replaceWave(archive.id, wave.row.archive, wave.row.index, wave.editRevision);
      if (!result) setNote({ key, text: "Wave replacement is unavailable.", error: true });
      else if ("error" in result) setNote({ key, text: result.error, error: true });
      else if (result.replaced) setNote({ key, text: "Wave replaced.", error: false });
    } catch (reason) {
      setNote({ key, text: errorMessage(reason), error: true });
    } finally {
      setBusy(false);
    }
  }

  const filterField = list && list.waves.length > 0 && <input className={layout.filter} type="search" placeholder="Filter waves" aria-label="Filter waves"
    title="Words of the name, the wave archive or the encoding (like dsp, ima or pcm16)" value={query} spellCheck={false}
    onChange={event => setQuery(event.target.value)} onKeyDown={event => { if (event.key === "Escape" && query) { event.stopPropagation(); setQuery(""); } }} />;
  const count = list ? (query.trim() ? `${rows.length.toLocaleString("en-US")} of ${list.waves.length.toLocaleString("en-US")}` : list.waves.length) : null;
  const header = <ViewHeader id={headingId} title="Waves" count={count} archive={archive} actions={filterField} />;

  if (!list) {
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      {list === null ? <EmptyState icon={<ViewIcon view="waves" />} title="Waves unavailable" />
        : error ? <p className={panel.status} data-error="">Couldn't list the waves: {error}</p>
          : <p className={panel.status} role="status">Loading…</p>}
    </div></section>;
  }
  if (!list.archives.length) {
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      <EmptyState icon={<ViewIcon view="waves" />} title="No waves" />
    </div></section>;
  }

  const wave = details.value;
  const shownNote = note && wave && note.key === waveKey(wave.row) ? note : null;
  const unreadable = list.archives.filter(each => each.error);
  const unused = list.waves.filter(row => !row.instruments && !row.sounds).length;
  return <section className={panel.view} aria-labelledby={headingId}>
    {header}
    <div className={`${layout.split} ${styles.waveSplit}`}>
      <WaveGrid archiveId={archive.id} list={list} rows={rows} selected={selected} onSelect={setSelected} onToggle={toggle}
        playing={playback.documentId === archive.id && playback.status !== "idle" ? playback.key : null}
        empty={query.trim() ? "No matching waves." : "No waves."} />
      <DetailsPane label="Wave" busy={details.loading || details.stale}>
        {wave ? <WaveDetails archive={archive} wave={wave} player={player} busy={busy || details.stale} note={shownNote}
          onToggle={() => toggle(wave.row)} onExport={() => { void exportWave(wave); }} onReplace={() => { void replaceWave(wave); }} />
          : details.error ? <p className={layout.status} data-error="" role="alert">Couldn't show the wave: {details.error}</p>
            : <p className={layout.aside} role="status">{selected === null ? "Select a wave."
              : wave === null ? "Wave no longer available. Select another wave." : "Loading…"}</p>}
      </DetailsPane>
    </div>
    <div className={panel.footer}>
      <span title={unreadable.length ? unreadable.map(each => `${each.label}: ${each.error}`).slice(0, 12).join("\n") : undefined}>
        {list.waves.length.toLocaleString("en-US")} {list.waves.length === 1 ? "wave" : "waves"} in {list.archives.length.toLocaleString("en-US")} wave {list.archives.length === 1 ? "archive" : "archives"}
        {unused > 0 && ` · ${unused.toLocaleString("en-US")} unused`}
        {unreadable.length > 0 && ` · ${unreadable.length.toLocaleString("en-US")} ${unreadable.length === 1 ? "archive" : "archives"} not readable`}</span>
      <span className={panel.shortcuts} title="Up/Down: select. Home/End: first/last. Page Up/Down: move a page. Space: play or stop the wave. Esc: stop it.">
        ↑ ↓ Navigate · Space Play / stop</span>
    </div>
  </section>;
}

/** The archive's wave list (desktop.getWaves). The last list stays while a refetch runs. null
    from a host without it, undefined until the first answer. */
function useWaveList(archive: ArchiveTab): { list: WaveList | null | undefined; error: string | null } {
  const answer = useHostFetch<WaveList | null>(archive.id, String(archive.editRevision), () => window.desktop.getWaves(archive.id),
    { cache: lists });
  return { list: answer.value, error: answer.error };
}

/** Virtualized wave rows like the sound list's. Arrow, Home, End and page keys select. Space
    plays or stops the selected wave. */
function WaveGrid({ archiveId, list: waves, rows, selected, onSelect, onToggle, playing, empty }: {
  archiveId: string; list: WaveList; rows: WaveRow[]; selected: string | null; onSelect(key: string): void; onToggle(row: WaveRow): void;
  playing: string | null; empty: string;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(() => kept.get(archiveId)?.scrollTop ?? 0);
  const [size, setSize] = useState({ width: 800, height: 480 });
  const frame = useRef(0);
  const scrolled = useRef(scrollTop);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    element.scrollTop = kept.get(archiveId)?.scrollTop ?? 0;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      const before = kept.get(archiveId);
      if (before) kept.set(archiveId, { ...before, scrollTop: scrolled.current });
    };
  }, [archiveId]);

  const columns = useMemo(() => COLUMNS.filter(column => size.width >= column.from), [size.width]);
  const style = { "--wave-columns": columns.map(column => column.width).join(" ") } as CSSProperties;
  const indexOf = useMemo(() => new Map(rows.map((row, index) => [waveKey(row), index])), [rows]);
  const at = selected === null ? null : indexOf.get(selected) ?? null;
  const total = rows.length;
  const start = Math.max(0, Math.floor((scrollTop - HEADING_HEIGHT) / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(total, Math.ceil((scrollTop + size.height) / ROW_HEIGHT) + OVERSCAN);

  /** Scrolls a row into view below the sticky headings */
  function reveal(index: number) {
    const element = viewport.current;
    if (!element) return;
    const top = HEADING_HEIGHT + index * ROW_HEIGHT;
    if (top - HEADING_HEIGHT < element.scrollTop) element.scrollTop = top - HEADING_HEIGHT;
    else if (top + ROW_HEIGHT > element.scrollTop + element.clientHeight) element.scrollTop = top + ROW_HEIGHT - element.clientHeight;
  }

  // Scroll the selection into view when the rows change, e.g. after filtering
  const revealed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (at === null || revealed.current === `${selected}|${total}`) return;
    revealed.current = `${selected}|${total}`;
    reveal(at);
  }, [at, selected, total]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || (event.target as HTMLElement).closest("input, textarea, select")) return;
    if (event.key === " " && !(event.target as HTMLElement).closest("button")) {
      event.preventDefault();
      if (at !== null && !event.repeat) onToggle(rows[at]!);
      return;
    }
    if (event.key === "Escape" && playing) {
      event.preventDefault();
      event.stopPropagation();
      const row = rows.find(each => waveKey(each) === playing);
      if (row) onToggle(row);
      return;
    }
    if (!total || event.shiftKey) return;
    const next = keyTarget(event.key, at, total, Math.max(1, Math.floor((size.height - HEADING_HEIGHT) / ROW_HEIGHT)));
    if (next === null) return;
    event.preventDefault();
    onSelect(waveKey(rows[next]!));
    reveal(next);
  }

  const rowId = (index: number) => `wave-${archiveId}-${index}`;
  return <div ref={grid} className={styles.grid} role="grid" aria-label="Waves" tabIndex={0} aria-rowcount={total + 1} aria-colcount={columns.length}
    aria-activedescendant={at !== null && at >= start && at < end ? rowId(at) : undefined} aria-keyshortcuts="ArrowUp ArrowDown Home End PageUp PageDown Space Escape"
    style={style} onKeyDown={onKeyDown}>
    <div ref={viewport} className={styles.viewport} onScroll={event => {
      scrolled.current = event.currentTarget.scrollTop;
      if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; setScrollTop(scrolled.current); });
    }}>
      <div className={`${styles.row} ${styles.columns}`} role="row" aria-rowindex={1}>
        {columns.map(column => <div key={column.key} role="columnheader" aria-label={column.label} title={column.hint}
          data-align={column.end ? "end" : undefined}>{column.title}</div>)}
      </div>
      {total === 0 ? <p className={styles.message}>{empty}</p>
        : <div className={styles.canvas} role="rowgroup" style={{ height: total * ROW_HEIGHT }}>
          {Array.from({ length: Math.max(0, end - start) }, (_, offset) => {
            const index = start + offset;
            const row = rows[index]!;
            const key = waveKey(row);
            const chosen = key === selected;
            const sounding = key === playing;
            const archive = waves.archives[row.archive];
            return <div key={key} id={rowId(index)} className={`${styles.row} ${styles.wave}`} role="row" aria-rowindex={index + 2} aria-selected={chosen}
              style={{ top: index * ROW_HEIGHT }} onClick={() => { onSelect(key); grid.current?.focus({ preventScroll: true }); }}
              onDoubleClick={() => onToggle(row)}>
              {columns.map(column => column.key === "play"
                ? <div key="play" role="gridcell" className={styles.playCell}>
                  <button type="button" className={styles.play} data-playing={sounding || undefined} disabled={Boolean(row.error)} tabIndex={-1}
                    aria-label={`${sounding ? "Stop" : "Play"} wave ${row.index} of ${archive?.label ?? "its wave archive"}`}
                    title={row.error ?? (sounding ? "Stop (Space)" : "Play wave (Space)")}
                    onDoubleClick={event => event.stopPropagation()}
                    onClick={event => { event.stopPropagation(); onSelect(key); grid.current?.focus({ preventScroll: true }); onToggle(row); }}>
                    {sounding ? <StopIcon /> : <PlayIcon />}</button>
                </div>
                : <div key={column.key} role="gridcell" data-align={column.end ? "end" : undefined}>{column.cell(row, archive)}</div>)}
            </div>;
          })}
        </div>}
    </div>
  </div>;
}
