import { useContext, useState, useSyncExternalStore } from "react";
import type { SoundEventDetails, SoundEventLayer, SoundEventStep } from "../../shared/altoStructure";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { SectionHeading, useShowSound } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import { SoundPlayerContext } from "../sounds/playerContext";
import { formatPlaybackTime } from "../sounds/playerTime";
import { errorMessage } from "../common";
import { DetailsPane, DetailsTitle, Fact, Facts, SoundLink } from "./ListDetailParts";
import { decibels, stepKind, triggerText, weightShares } from "./altoStructureModel";
import { SETTLE_MS, useHostFetch } from "./useHostFetch";
import styles from "./ListDetail.module.css";
import tree from "./SoundEventPane.module.css";

// A sound event's pane in the Events view (views/alto_structure.py): what starts it, the tree of
// containers it picks through and the recordings it can play. Play picks one variation the way its
// containers do. Each pick after the first uses a new seed.

const noSubscribe = () => () => {};
const noSnapshot = () => null;

export function SoundEventPane({ archive, index }: { archive: ArchiveTab; index: number }) {
  const answer = useHostFetch(`${archive.id}/${index}`, "", () => window.desktop.getSoundEvent(archive.id, index), { settle: SETTLE_MS });
  const value = answer.value;
  if (!value || "error" in value || "pending" in value || "available" in value) {
    const problem = answer.error ?? (value && "error" in value ? value.error : null);
    return <DetailsPane label="Event" busy={!problem}>
      {problem ? <p className={styles.status} data-error="" role="alert">Couldn't show the event: {problem}</p>
        : <p className={styles.aside} role="status">Loading…</p>}
    </DetailsPane>;
  }
  return <EventDetails archive={archive} details={value} />;
}

function EventDetails({ archive, details }: { archive: ArchiveTab; details: SoundEventDetails }) {
  const player = useContext(SoundPlayerContext);
  const state = useSyncExternalStore(player?.subscribe ?? noSubscribe, player?.getSnapshot ?? noSnapshot);
  const [seed, setSeed] = useState(0);
  const [picked, setPicked] = useState<{ token: string; path: number[]; layers: SoundEventLayer[]; duration: number | null } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const mine = Boolean(picked && state?.documentId === archive.id && state.selection.eventPreview === picked.token);
  const playable = details.recordings.some(recording => recording.soundId !== null);

  async function play(next: number) {
    if (!player || preparing) return;
    setPreparing(true);
    setError("");
    try {
      const preview = await window.desktop.prepareSoundEventPreview(archive.id, details.index, next);
      if (preview.error !== undefined) { setError(preview.error); return; }
      setSeed(next);
      setPicked({ token: preview.token, path: preview.path, layers: preview.layers, duration: preview.duration });
      await player.play(archive.id, { sound_id: -1, name: details.key, sound_type: "STRM", group_name: null, player_index: 0 },
        0, false, null, { eventPreview: preview.token });
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setPreparing(false);
    }
  }

  const path = new Set(picked?.path ?? []);
  const missing = details.missing.length;
  return <DetailsPane label={`Event ${details.key}`}>
    <DetailsTitle name={details.key} label={details.key} index={details.index} />
    <Facts label="Event">
      <Fact label="User" hint="The SLink user that plays it, usually an actor">
        {details.user}{!details.userNamed && <span className={styles.aside}>name hash</span>}</Fact>
      {details.triggers.length > 0 && <Fact label="Starts on">
        {details.triggers.map((trigger, at) => <span key={at} className={styles.tag}>{triggerText(trigger)}</span>)}</Fact>}
      {details.group && <Fact label="Group" hint="The mix group it plays through, in the Mix view">{details.group}</Fact>}
      {details.distance && <Fact label="Attenuation" hint="Its distance setting">{details.distance}</Fact>}
      <Fact label="Recordings">{details.recordings.length.toLocaleString("en-US")}
        {missing > 0 && <span data-tone="warning">{missing.toLocaleString("en-US")} missing</span>}</Fact>
    </Facts>

    <div className={tree.transport}>
      <button type="button" className={panel.button} data-primary="" disabled={!player || !playable || preparing}
        onClick={() => { void play(picked ? seed + 1 : seed); }}>{preparing ? "Preparing…" : picked ? "Play another" : "Play"}</button>
      {mine && <button type="button" className={panel.button} onClick={() => player?.stop()}>Stop</button>}
      {picked?.duration !== null && picked?.duration !== undefined && <span className={styles.aside}>{formatPlaybackTime(picked.duration)}</span>}
    </div>
    {error && <p className={styles.status} data-error="" role="alert">{error}</p>}
    {picked && <PickedLayers archive={archive} layers={picked.layers} />}

    <section className={styles.section} aria-label="Structure">
      <SectionHeading title="Structure" hint="Containers and recordings. The last pick is highlighted." />
      <ul className={tree.tree}><Step archive={archive} step={details.tree} weight={null} path={path} /></ul>
    </section>
    <Recordings archive={archive} details={details} />
  </DetailsPane>;
}

function PickedLayers({ archive, layers }: { archive: ArchiveTab; layers: SoundEventLayer[] }) {
  return <section className={styles.section} aria-label="Picked">
    <SectionHeading title="Picked" count={layers.length} />
    <table className={styles.table}>
      <colgroup><col /><col style={{ width: "18%" }} /><col style={{ width: "14%" }} /><col style={{ width: "14%" }} /></colgroup>
      <thead><tr><th scope="col">Recording</th><th scope="col" data-align="end">Volume</th><th scope="col" data-align="end">Pitch</th>
        <th scope="col" data-align="end">Delay</th></tr></thead>
      <tbody>{layers.map((layer, at) => <tr key={at}>
        <td title={layer.recording}><SoundLink archive={archive} sound={{ soundId: layer.soundId, name: layer.recording, type: "STRM" }} /></td>
        <td data-align="end">{decibels(layer.volume)}</td>
        <td data-align="end">{layer.pitch.toFixed(3)}</td>
        <td data-align="end">{layer.delay ? `${layer.delay.toFixed(2)} s` : "–"}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}

/** One call of the tree and its children */
function Step({ archive, step, weight, path }: { archive: ArchiveTab; step: SoundEventStep; weight: number | null; path: ReadonlySet<number> }) {
  const showSound = useShowSound(archive.id);
  const shares = weightShares(step.children);
  const name = step.kind === "recording" && step.recording
    ? step.soundId !== null && showSound
      ? <button type="button" className={styles.link} onClick={() => showSound(step.soundId!)}>{step.recording}</button>
      : <span className={styles.unnamed} title="Not in this collection">{step.recording}</span>
    : <span>{step.key}</span>;
  return <li>
    <div className={tree.step} data-picked={path.has(step.call) || undefined}>
      <span className={tree.kind}>{stepKind(step.kind)}</span>
      {name}
      {step.kind === "recording" && step.key !== step.recording && <span className={styles.aside}>{step.key}</span>}
      {step.property && <span className={styles.aside}>on {step.property}</span>}
      {step.target && <span className={styles.aside}>to {step.target}</span>}
      {weight !== null && <span className={styles.tag}>{weight}%</span>}
      {step.condition && <span className={styles.tag}>{step.condition}</span>}
      {step.settings.map(([label, value]) => <span key={label} className={tree.setting}>{label} {value}</span>)}
    </div>
    {step.children.length > 0 && <ul>
      {step.children.map((child, at) => <Step key={`${child.call}/${at}`} archive={archive} step={child} weight={shares[at] ?? null} path={path} />)}
    </ul>}
  </li>;
}

// Recordings the section lists before "and N more"
const FIRST_RECORDINGS = 24;

function Recordings({ archive, details }: { archive: ArchiveTab; details: SoundEventDetails }) {
  const [all, setAll] = useState(false);
  const shown = all ? details.recordings : details.recordings.slice(0, FIRST_RECORDINGS);
  const more = details.recordings.length - shown.length;
  return <section className={styles.section} aria-label="Recordings">
    <SectionHeading title="Recordings" count={details.recordings.length} hint="Every recording it can play" />
    {details.recordings.length === 0 ? <p className={styles.aside}>Plays no recording.</p> : <ul className={tree.recordings}>
      {shown.map(recording => <li key={recording.name}>{recording.soundId !== null
        ? <SoundLink archive={archive} sound={{ soundId: recording.soundId, name: recording.name, type: "STRM" }} />
        : <span className={styles.unnamed} title="Not in this collection">{recording.name}</span>}</li>)}
    </ul>}
    {more > 0 && <button type="button" className={styles.link} onClick={() => setAll(true)}>Show {more.toLocaleString("en-US")} more</button>}
    {details.missing.length > 0 && <p className={styles.note} title={details.missing.join("\n")}>
      Missing: {details.missing.slice(0, 6).join(", ")}{details.missing.length > 6 ? ` and ${details.missing.length - 6} more` : ""}</p>}
  </section>;
}
