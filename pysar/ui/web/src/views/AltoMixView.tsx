import type { AltoMixDetails, AltoMixKind, AltoMixList, AltoMixRow, AltoSend } from "../../shared/altoStructure";
import { SectionHeading } from "../sidebar/PanelParts";
import { viewName } from "../sidebar/sidebarState";
import panel from "../sidebar/panel.module.css";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { DetailsPane, DetailsTitle, Fact, Facts, ItemName, type Column } from "./ListDetailParts";
import { ItemPane, ItemsView } from "./ItemsView";
import { decibels } from "./altoStructureModel";
import { moreThan } from "./listDetailModel";
import { useViewActions } from "./viewActions";
import styles from "./ListDetail.module.css";

// Players view of an Alto collection, titled Mix (views/alto_structure.py): what sound plays through. Each
// event names a mix group (GroupName). Groups sit in a tree of folders and send to buses, which
// apply effects and send on until the final mix.

const NOUN: [string, string] = ["group or bus", "groups or buses"];
const KINDS: Record<AltoMixKind, string> = { folder: "Folder", group: "Group", bus: "Bus" };
const COLUMNS: Column<AltoMixRow>[] = [
  { key: "name", title: "Name", width: "minmax(120px, 1fr)", cell: row => <span title={row.path}><ItemName name={row.name} label={row.label} /></span> },
  { key: "kind", title: "Kind", width: "70px", cell: row => <span className={styles.kindText}>{KINDS[row.kind]}</span> },
  { key: "events", title: "Events", width: "70px", end: true, hint: "The events that play through it",
    cell: row => row.events === null ? <span className={styles.muted}>–</span> : row.events.toLocaleString("en-US") },
];

export function AltoMixView({ archive }: { archive: ArchiveTab }) {
  return <ItemsView<AltoMixList, AltoMixRow> archive={archive} view="players" noun={NOUN} heading={viewName("players", archive.family)} load={() => window.desktop.getAltoMix(archive.id)}
    rows={list => list.players} columns={() => COLUMNS} pickHint="Select a group or bus." none={() => "This game lists no mix groups or buses."}
    pane={(index, version) => <ItemPane<AltoMixDetails> identity={`${archive.id}/${index}`} version={version}
      load={() => window.desktop.getAltoMixItem(archive.id, index)} noun={NOUN} looking="Loading…">
      {details => <MixDetails archive={archive} details={details} />}
    </ItemPane>} />;
}

function MixDetails({ archive, details }: { archive: ArchiveTab; details: AltoMixDetails }) {
  return <DetailsPane label={`${KINDS[details.kind]} ${details.label}`}>
    <DetailsTitle name={details.name} label={details.label} index={details.index} />
    {details.kind === "bus" ? <BusFacts details={details} /> : <GroupFacts archive={archive} details={details} />}
  </DetailsPane>;
}

function Sends({ sends }: { sends: AltoSend[] }) {
  return <>{sends.map(send => <span key={send.name} className={styles.tag} title={`Send ${decibels(send.volume)}`}>
    {send.name}{send.volume !== 1 && ` ${decibels(send.volume)}`}</span>)}</>;
}

function BusFacts({ details }: { details: Extract<AltoMixDetails, { kind: "bus" }> }) {
  return <Facts label="Bus">
    <Fact label="Kind">Bus</Fact>
    {details.channels !== null && <Fact label="Channels">{details.channels}</Fact>}
    {details.volume !== null && <Fact label="Volume">{decibels(details.volume)}</Fact>}
    <Fact label="Effects">{details.effects.length ? details.effects.map(effect => <span key={effect} className={styles.tag}>{effect}</span>)
      : <span className={styles.aside}>None</span>}</Fact>
    <Fact label="Sends to">{details.sends.length ? <Sends sends={details.sends} /> : <span className={styles.aside}>None</span>}</Fact>
    <Fact label="Receives from">{details.sources.length
      ? details.sources.map(source => <span key={`${source.kind}/${source.name}`} className={styles.tag}>{source.name}</span>)
      : <span className={styles.aside}>None</span>}</Fact>
  </Facts>;
}

function GroupFacts({ archive, details }: { archive: ArchiveTab; details: Extract<AltoMixDetails, { kind: "folder" | "group" }> }) {
  const actions = useViewActions();
  const more = moreThan(details.eventCount, details.events.length);
  return <>
    <Facts label="Group">
      <Fact label="Kind">{KINDS[details.kind]}</Fact>
      <Fact label="Path">{details.path}</Fact>
      {details.children.length > 0 && <Fact label="Holds">{details.children.map(child => <span key={child} className={styles.tag}>{child}</span>)}</Fact>}
      <Fact label="Sends to" hint="The buses it plays into, with their send levels">
        {details.sends.length ? <Sends sends={details.sends} /> : <span className={styles.aside}>None</span>}</Fact>
      {details.ducking.length > 0 && <Fact label="Ducked by" hint="Manual ducking presets that lower it">
        {details.ducking.map(duck => <span key={duck.preset} className={styles.tag}
          title={`In ${duck.duckIn ?? 0} s, out ${duck.duckOut ?? 0} s`}>{duck.preset} {duck.volume !== null ? decibels(duck.volume) : ""}</span>)}</Fact>}
      {details.pauses.length > 0 && <Fact label="Paused by">{details.pauses.map(pause => <span key={pause} className={styles.tag}>{pause}</span>)}</Fact>}
    </Facts>
    <section className={styles.section} aria-label="Events">
      <SectionHeading title="Events" count={details.pending ? null : details.eventCount}
        actions={details.eventCount > 0 && <button type="button" className={panel.button} data-small=""
          onClick={() => actions.showEvent(archive.id, { id: null, query: details.name })}>Show events</button>} />
      {details.pending ? <p className={styles.aside} role="status">Loading…</p>
        : details.eventCount === 0 ? <p className={styles.aside}>No events play through it directly.</p> : <>
          <ul className={panel.card}>{details.events.map(event => <li key={event.index} className={panel.cardRow}>
            <button type="button" className={`${panel.rowButton} ${styles.soundRow}`} data-row=""
              onClick={() => actions.showEvent(archive.id, { id: `s${event.index}`, query: `${event.key} ${event.user}` })}>
              <span className={styles.soundText}>{event.key}</span><span className={styles.muted}>{event.user}</span>
            </button>
          </li>)}</ul>
          {more && <p className={styles.more}>{more}.</p>}
        </>}
    </section>
  </>;
}
