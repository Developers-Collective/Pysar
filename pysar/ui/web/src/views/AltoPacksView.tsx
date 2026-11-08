import type { AltoPackDetails, AltoPackList, AltoPackRow } from "../../shared/altoStructure";
import { SectionHeading, TypePill, useShowSound } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { DetailsPane, DetailsTitle, Fact, Facts, ItemName, type Column } from "./ListDetailParts";
import { ItemPane, ItemsView } from "./ItemsView";
import { moreThan } from "./listDetailModel";
import { useViewActions } from "./viewActions";
import styles from "./ListDetail.module.css";

// Groups view of an Alto collection (views/alto_structure.py): the game's resource list packs.
// Each SLink user, usually an actor, has the resource files the game loads together for it.

const NOUN: [string, string] = ["group", "groups"];
const COLUMNS: Column<AltoPackRow>[] = [
  { key: "id", title: "ID", width: "56px", end: true, cell: row => <span className={styles.muted}>{row.index}</span> },
  { key: "name", title: "Name", width: "minmax(120px, 1fr)", cell: row => <ItemName name={row.name} label={row.label} /> },
  { key: "files", title: "Files", width: "56px", end: true, hint: "The resource files it loads", cell: row => row.resourceCount.toLocaleString("en-US") },
  { key: "recordings", title: "Recordings", width: "84px", end: true, hint: "The recordings in those files",
    cell: row => row.recordingCount.toLocaleString("en-US") },
];

export function AltoPacksView({ archive }: { archive: ArchiveTab }) {
  return <ItemsView<AltoPackList, AltoPackRow> archive={archive} view="groups" noun={NOUN} load={() => window.desktop.getAltoPacks(archive.id)}
    rows={list => list.groups} columns={() => COLUMNS} pickHint="Select a group." none={() => "This game lists no resource packs."}
    pane={(index, version) => <ItemPane<AltoPackDetails> identity={`${archive.id}/${index}`} version={version}
      load={() => window.desktop.getAltoPack(archive.id, index)} noun={NOUN} looking="Loading…">
      {details => <PackDetails archive={archive} details={details} />}
    </ItemPane>} />;
}

function PackDetails({ archive, details }: { archive: ArchiveTab; details: AltoPackDetails }) {
  const actions = useViewActions();
  const showSound = useShowSound(archive.id);
  const more = moreThan(details.sounds.count, details.sounds.first.length);
  return <DetailsPane label={`Group ${details.label}`}>
    <DetailsTitle name={details.name} label={details.label} index={details.index}>
      {details.user && <button type="button" className={panel.button} data-small=""
        onClick={() => actions.showEvent(archive.id, { id: null, query: details.user! })}>Show events</button>}
    </DetailsTitle>
    <Facts label="Group">
      <Fact label="Files">{details.files.length.toLocaleString("en-US")}</Fact>
      <Fact label="Recordings">{details.sounds.count.toLocaleString("en-US")}</Fact>
    </Facts>
    <section className={styles.section} aria-label="Files">
      <SectionHeading title="Files" count={details.files.length} hint="The resource files the game loads for it" />
      <table className={styles.table}>
        <colgroup><col /><col style={{ width: "22%" }} /></colgroup>
        <thead><tr><th scope="col">File</th><th scope="col" data-align="end">Recordings</th></tr></thead>
        <tbody>{details.files.map(file => <tr key={file.name}>
          <td title={file.name}>{file.name}</td>
          <td data-align="end">{file.recordingCount ? file.recordingCount.toLocaleString("en-US") : <span className={styles.muted}>Not in this collection</span>}</td>
        </tr>)}</tbody>
      </table>
    </section>
    <section className={styles.section} aria-label="Recordings">
      <SectionHeading title="Recordings" count={details.sounds.count} />
      {details.sounds.count === 0 ? <p className={styles.aside}>No recordings of it are in this collection.</p> : <>
        <ul className={panel.card}>{details.sounds.first.map(sound => <li key={sound.soundId} className={panel.cardRow}>
          <button type="button" className={`${panel.rowButton} ${styles.soundRow}`} disabled={!showSound} data-row=""
            onClick={() => showSound?.(sound.soundId)}>
            <span className={styles.soundId}>{sound.soundId}</span><TypePill type={sound.type} /><span className={styles.soundText}>{sound.name}</span>
          </button>
        </li>)}</ul>
        {more && <p className={styles.more}>{more}.</p>}
      </>}
    </section>
  </DetailsPane>;
}
