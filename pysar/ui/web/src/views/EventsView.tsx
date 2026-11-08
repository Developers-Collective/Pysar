import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AltoEvent, AltoEvents, AltoEventSummary, AltoProperty, AltoLiveState } from "../../shared/altoEvents";
import type { AltoUnavailable, SoundEventList, SoundEventRow } from "../../shared/altoStructure";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { archiveCache } from "../shell/archiveCaches";
import { ViewIcon } from "../icons";
import { EmptyState, ViewHeader } from "../sidebar/PanelParts";
import { errorMessage } from "../common";
import { DetailsPane, ItemList, type Column } from "./ListDetailParts";
import { SoundEventPane } from "./SoundEventPane";
import { takeFocus } from "./altoStructureModel";
import { SETTLE_MS } from "./useHostFetch";
import list from "./ListDetail.module.css";
import { SoundPlayerContext } from "../sounds/playerContext";
import { formatPlaybackTime } from "../sounds/playerTime";
import { acknowledgeLiveInputs, eventInputs, initialEventInputs, inputKind, liveEventInputs, type PendingLiveInput } from "./altoEventModel";
import { liveEventUpdates } from "./liveEventUpdates";
import panel from "../sidebar/panel.module.css";
import styles from "./EventsView.module.css";

const noSubscribe = () => () => {};
const noSnapshot = () => null;

// Events view of an Alto collection: the game's SLink sound events and its BGM events in one list,
// searched on the host (views/alto_structure.py). A sound event's pane is SoundEventPane.tsx. A BGM
// event's pane below plays it live or as its initial selection (playback/alto_events.py).

const EVENT_ROWS = 400;
// How often the list asks again while the host links events to recordings
const PENDING_MS = 400;
type Row = SoundEventRow & { index: number; label: string };
const COLUMNS: Column<Row>[] = [
  { key: "name", title: "Name", width: "minmax(120px, 1fr)", cell: row => <>
    <span className={list.cellText} title={row.name}>{row.name}</span>{row.kind === "music" && <span className={list.tag}>BGM</span>}</> },
  { key: "user", title: "User", width: "minmax(100px, .8fr)", optional: true, hint: "The SLink user, usually the actor that plays it",
    cell: row => <span className={`${list.cellText} ${list.muted}`} title={row.user}>{row.user}</span> },
  { key: "recordings", title: "Recordings", width: "84px", end: true, hint: "The recordings it can play",
    cell: row => row.recordings.toLocaleString("en-US") },
];
// The search and picked event per archive, for when the view shows again
const remembered = archiveCache<{ query: string; id: string | null }>();

export function EventsView({ archive }: { archive: ArchiveTab }) {
  const [state, setState] = useState(() => {
    const focus = takeFocus(archive.id);
    return focus ?? remembered.get(archive.id) ?? { query: "", id: null };
  });
  const { query, id } = state;
  useEffect(() => { remembered.set(archive.id, state); }, [archive.id, state]);
  const [answer, setAnswer] = useState<{ query: string; value: SoundEventList | AltoUnavailable } | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      void window.desktop.getSoundEvents(archive.id, query, EVENT_ROWS).then(value => {
        if (!live) return;
        setAnswer({ query, value }); setError("");
        if (value.pending) window.setTimeout(() => { if (live) setTick(next => next + 1); }, PENDING_MS);
      }, reason => { if (live) setError(errorMessage(reason)); });
    }, answer ? SETTLE_MS * 2 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [archive.id, query, tick]);
  const value = answer?.value;
  const listed = value && value.rows ? value : null;
  const rows: Row[] = listed ? listed.rows.map((row, index) => ({ ...row, index, label: row.name })) : [];
  const picked = rows.find(row => row.id === id) ?? (id === null ? rows[0] : undefined);
  const shownId = picked?.id ?? id;
  const headingId = `events-${archive.id}`;
  const search = <input className={list.filter} type="search" placeholder="Filter events" aria-label="Filter events" value={query}
    spellCheck={false} onChange={event => setState({ query: event.target.value, id: null })} />;
  const count = listed ? (listed.matched > rows.length || query.trim()
    ? `${listed.matched.toLocaleString("en-US")} of ${listed.total.toLocaleString("en-US")}` : listed.total) : null;
  const header = <ViewHeader id={headingId} title="Events" archive={archive} count={count} actions={search} />;
  if (!listed) {
    const unavailable = value && !value.pending ? value as AltoUnavailable : null;
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      {error ? <p className={panel.status} data-error="">Couldn't list the events: {error}</p>
        : unavailable ? <EmptyState icon={<ViewIcon view="events" />} title="No events">
          {unavailable.error ?? "Open a game's Sound folder to list its events."}</EmptyState>
          : <p className={panel.status} role="status">Loading…</p>}
    </div></section>;
  }
  return <section className={panel.view} aria-labelledby={headingId}>
    {header}
    <div className={list.split}>
      <ItemList label="Events" columns={COLUMNS} rows={rows} selected={picked ? picked.index : null}
        onSelect={index => setState({ query, id: rows[index]?.id ?? null })} empty="No matching events." />
      {shownId?.startsWith("s") ? <SoundEventPane key={shownId} archive={archive} index={Number(shownId.slice(1))} />
        : shownId?.startsWith("m") && picked ? <MusicPane key={shownId} archive={archive} name={picked.name} />
          : <DetailsPane label="Event"><p className={list.aside}>Select an event.</p></DetailsPane>}
    </div>
  </section>;
}

/** A BGM event's pane. Its properties come from the game's BGM catalog. */
function MusicPane({ archive, name }: { archive: ArchiveTab; name: string }) {
  const [catalog, setCatalog] = useState<AltoEvents | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void window.desktop.getAltoEvents(archive.id).then(value => { if (current) setCatalog(value); },
      reason => { if (current) setError(String(reason)); });
    return () => { current = false; };
  }, [archive.id]);
  const event = catalog?.events.find(each => each.name === name);
  if (error || catalog?.error) return <DetailsPane label="BGM event"><p className={list.status} data-error="" role="alert">{error || catalog?.error}</p></DetailsPane>;
  if (!catalog) return <DetailsPane label="BGM event" busy><p className={list.aside} role="status">Loading…</p></DetailsPane>;
  if (!event) return <DetailsPane label="BGM event"><p className={list.aside}>The BGM catalog has no event named {name}.</p></DetailsPane>;
  return <EventPane archive={archive} event={event} globals={catalog.globals} />;
}

function EventPane({ archive, event, globals }: { archive: ArchiveTab; event: AltoEventSummary; globals: AltoProperty[] }) {
  const player = useContext(SoundPlayerContext);
  const state = useSyncExternalStore(player?.subscribe ?? noSubscribe, player?.getSnapshot ?? noSnapshot);
  const mine = state?.documentId === archive.id && state.sound?.name === event.name && Boolean(state.selection.eventPreview || state.selection.eventLive);
  const [mode, setMode] = useState<"live" | "snapshot">("live");
  const liveToken = mine ? state?.selection.eventLive : undefined;
  const running = mine && (state?.status === "playing" || state?.status === "loading" || state?.status === "paused");
  const [live, setLive] = useState<{ token: string; value: AltoLiveState } | null>(null);
  const liveState = liveToken === live?.token ? live?.value : null;
  const [liveError, setLiveError] = useState("");
  const updates = useRef<ReturnType<typeof liveEventUpdates> | null>(null);
  const properties = useMemo(() => [...globals, ...event.properties], [globals, event.properties]);
  const [inputs, setInputs] = useState(() => initialEventInputs(properties));
  const inputsRef = useRef(inputs);
  const focused = useRef(new Set<string>());
  const invalid = useRef(new Set<string>());
  const pending = useRef<Record<string, PendingLiveInput>>({});
  function fields(values: Record<string, string>) { inputsRef.current = values; setInputs(values); }
  const [seed, setSeed] = useState("0");
  const parsed = eventInputs(properties, inputs, seed);
  const requestKey = JSON.stringify([parsed.values, parsed.seed]);
  const [answer, setAnswer] = useState<{ key: string; value?: AltoEvent; error?: string } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [playError, setPlayError] = useState("");
  const preparation = useRef<object | null>(null);
  useEffect(() => () => { preparation.current = null; }, []);
  useEffect(() => {
    setLiveError("");
    pending.current = {};
    if (!liveToken) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    const channel = liveEventUpdates(async patch => {
      const selected = player?.getSnapshot();
      if (selected?.documentId !== archive.id || selected.selection.eventLive !== liveToken) return { error: null };
      const sent = Object.fromEntries(Object.keys(patch).map(id => [id, pending.current[id]!]).filter(([, command]) => command));
      try {
        const result = await window.desktop.updateAltoLivePreview(archive.id, liveToken, patch);
        if (current) pending.current = acknowledgeLiveInputs(pending.current, sent, result.error === null ? result.revision : null);
        return result;
      } catch (error) {
        if (current) pending.current = acknowledgeLiveInputs(pending.current, sent, null);
        throw error;
      }
    },
      error => { if (current) setLiveError(error); });
    updates.current = channel;
    async function poll() {
      try {
        const answer = await window.desktop.getAltoLivePreview(archive.id, liveToken!);
        if (!current) return;
        if ("error" in answer) { setLiveError(answer.error); return; }
        setLive({ token: liveToken!, value: answer });
        const synced = liveEventInputs(inputsRef.current, answer.properties, answer.revision,
          new Set([...focused.current, ...invalid.current]), pending.current);
        pending.current = synced.pending;
        fields(synced.inputs);
        if (!answer.ended && running) timer = setTimeout(() => { void poll(); }, 250);
      } catch (error) { if (current) setLiveError(String(error)); }
    }
    void poll();
    return () => { current = false; clearTimeout(timer); channel.close(); if (updates.current === channel) updates.current = null; };
  }, [archive.id, liveToken, running]);
  useEffect(() => {
    let current = true;
    setPlayError("");
    if (parsed.error !== null || mode === "live") return;
    const timer = window.setTimeout(() => {
      void window.desktop.getAltoEvent(archive.id, event.name, parsed.values, parsed.seed).then(
        value => { if (current) setAnswer({ key: requestKey, value }); },
        reason => { if (current) setAnswer({ key: requestKey, error: String(reason) }); });
    }, 120);
    return () => { current = false; window.clearTimeout(timer); };
  }, [archive.id, event.name, requestKey, mode]);
  const current = answer?.key === requestKey ? answer : null;
  const detail = current?.value;
  const canPlay = Boolean(player && (mode === "live" || (detail?.layers.length && !detail.problems.length)) && !parsed.error && !preparing);
  async function play() {
    if (!player || parsed.error !== null || !canPlay || preparation.current) return;
    const request = {};
    const previous = player.getSnapshot();
    preparation.current = request;
    setPreparing(true); setPlayError("");
    try {
      const preview = mode === "live"
        ? await window.desktop.prepareAltoLivePreview(archive.id, event.name, parsed.values, parsed.seed)
        : await window.desktop.prepareAltoEventPreview(archive.id, event.name, parsed.values, parsed.seed);
      if (preparation.current !== request) return;
      const selected = player.getSnapshot();
      if (selected.documentId !== previous.documentId || selected.sound !== previous.sound || selected.selection !== previous.selection) return;
      if (preview.error || !preview.token) { setPlayError(preview.error ?? "Couldn't prepare the event."); return; }
      await player.play(archive.id, { sound_id: -1, name: event.name, sound_type: "STRM", group_name: null, player_index: 0 },
        0, false, null, mode === "live" ? { eventLive: preview.token } : { eventPreview: preview.token });
    } catch (reason) { if (preparation.current === request) setPlayError(String(reason)); }
    finally {
      if (preparation.current === request) { preparation.current = null; setPreparing(false); }
    }
  }
  function stop() {
    preparation.current = null;
    setPreparing(false);
    updates.current?.close();
    updates.current = null;
    if (mine) player?.stop();
  }
  const change = (id: string, value: string) => {
    fields({ ...inputsRef.current, [id]: value });
    const property = properties.find(each => each.id === id)!;
    const edited = eventInputs([property], { [id]: value }, "0");
    if (edited.error === null) invalid.current.delete(id); else invalid.current.add(id);
    if (running && liveToken && edited.error === null) {
      pending.current[id] = { value: edited.values[id]!, revision: null };
      updates.current?.update(edited.values);
    }
  };
  const focus = (id: string, editing: boolean) => { if (editing) focused.current.add(id); else focused.current.delete(id); };
  const problems = mode === "live" ? liveState?.problems ?? [] : detail?.problems ?? [];
  const warnings = mode === "live" ? liveState?.warnings ?? [] : detail?.warnings ?? [];
  const waiting = mode === "live" ? liveState?.waiting ?? [] : detail?.waiting ?? [];
  return <article className={styles.detail} aria-label={`${event.name} event`}>
    <header><small>{event.nodes} nodes</small><h2>{event.name}</h2>
      <p>{mode === "live" ? "Changes apply during playback. Seeking is unavailable."
        : "Changes apply when playback restarts."}</p>
    </header>
    <label className={styles.property}><span>Playback mode</span><select aria-label="Event playback mode" value={mode}
      onChange={e => { stop(); setMode(e.target.value as "live" | "snapshot"); }}>
      <option value="live">Live</option><option value="snapshot">Initial selection</option>
    </select></label>
    <fieldset className={styles.controls} disabled={preparing}>
      <legend>{running && liveToken ? "Live properties" : "Starting conditions"}</legend>
      {event.properties.map(property => <PropertyInput key={property.id} property={property} value={inputs[property.id]!} current={liveState?.properties[property.id]} onChange={change} onFocus={focus} />)}
      <label className={styles.property}><span>Random seed {running && liveToken ? "(next start)" : ""}</span><input type="number" min={0} max={0xffffffff} step={1} value={seed} onChange={e => setSeed(e.target.value)} /></label>
      <button type="button" onClick={() => {
        fields(initialEventInputs(properties)); setSeed("0"); invalid.current.clear();
        if (running && liveToken) {
          pending.current = Object.fromEntries(properties.map(p => [p.id, { value: p.initial, revision: null }]));
          updates.current?.update(Object.fromEntries(properties.map(p => [p.id, p.initial])));
        }
      }}>Reset properties</button>
      {globals.length > 0 && <details className={styles.globals}><summary>Global properties ({globals.length})</summary>
        <div className={styles.controls}>{globals.map(property => <PropertyInput key={property.id} property={property} value={inputs[property.id]!} current={liveState?.properties[property.id]} onChange={change} onFocus={focus} />)}</div>
      </details>}
    </fieldset>
    <div className={styles.transport}>
      <button type="button" disabled={!canPlay} onClick={() => { void play(); }}>{preparing ? "Preparing…" : mode === "live" ? running ? "Restart live" : "Play live" : "Play selection"}</button>
      {running && <button type="button" onClick={() => player?.toggle()}>{state?.status === "paused" ? "Resume" : "Pause"}</button>}
      <button type="button" disabled={!mine && !preparing} onClick={stop}>Stop</button>
      {mode === "live" && liveState ? <span role="status">{liveState.ended ? "Ended" : state?.status === "paused" ? "Paused" : "Live"} · {formatPlaybackTime(liveState.elapsed)}</span>
        : mode === "snapshot" && detail?.duration !== null && detail?.duration !== undefined && <span>{formatPlaybackTime(detail.duration)}</span>}
    </div>
    {parsed.error || (mode === "snapshot" && current?.error) || liveError || playError ? <p className={styles.error} role="alert">{parsed.error || (mode === "snapshot" && current?.error) || liveError || playError}</p>
      : mode === "snapshot" && !current ? <p role="status">Loading…</p> : null}
    {problems.length > 0 && <section className={styles.problems}><h3>Playback problems</h3><ul>{problems.map((problem, i) => <li key={i}>{problem}</li>)}</ul></section>}
    {warnings.length > 0 && <section><h3>Playback limits</h3><ul>{warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul></section>}
    {mode === "live" && <section><h3>Active recordings ({liveState?.active.length ?? 0})</h3>
      {liveState?.active.length ? <table className={styles.layers}><thead><tr><th>Recording / node</th><th>Volume</th></tr></thead>
        <tbody>{liveState.active.map((layer, i) => <tr key={`${layer.nodeId}/${i}`}><td><strong>{layer.assetName}</strong><small>{layer.key} · {layer.nodeId}</small></td><td>{layer.volume.toFixed(3)}</td></tr>)}</tbody></table>
        : <p>{liveState ? "No active recordings." : "Select Play live to start."}</p>}
    </section>}
    {mode === "snapshot" && detail && <>
      <section><h3>Selected recordings ({detail.layers.length})</h3>
        {detail.layers.length ? <table className={styles.layers}><thead><tr><th>Recording</th><th>Volume</th><th>Pitch</th></tr></thead>
          <tbody>{detail.layers.map((layer, i) => <tr key={`${layer.key}/${i}`}><td title={layer.path ?? "Recording is missing"}><strong>{layer.assetName}</strong>
            {layer.key !== layer.assetName && <small>{layer.key}</small>}</td><td>{layer.volume.toFixed(3)}</td><td>{layer.pitch.toFixed(3)}</td></tr>)}</tbody></table>
          : <p>No recordings match these conditions.</p>}
      </section>
    </>}
    {waiting.length > 0 && <section><h3>Waiting nodes</h3><ul>{waiting.map((node, i) => <li key={i}>{node}</li>)}</ul></section>}
  </article>;
}

function PropertyInput({ property, value, current, onChange, onFocus }: { property: AltoProperty; value: string; current?: boolean | number | string; onChange(id: string, value: string): void; onFocus(id: string, editing: boolean): void }) {
  const kind = inputKind(property);
  const label = `${property.name ?? property.id} · ${property.kind}`;
  return <label className={styles.property} title={`${property.id}, name hash 0x${property.nameHash}`} onFocus={() => onFocus(property.id, true)} onBlur={() => onFocus(property.id, false)}>
    <span>{label}</span>
    {kind === "Bool" ? <input type="checkbox" checked={value === "true"} onChange={e => onChange(property.id, String(e.target.checked))} />
      : <input type={kind === "String" ? "text" : "number"} step={kind === "Int" ? 1 : "any"} value={value}
        onChange={e => onChange(property.id, e.target.value)} />}
    {current !== undefined && <small>Current: {String(current)}</small>}
  </label>;
}
