import type { AltoPackDetails, AltoPackList, AltoPackRow } from "../../../shared/altoStructure";
import { count } from "../../core/wording/words";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewActions } from "../../core/workspace/viewActions";
import { ItemPane, ItemsView } from "../../ui/itemViews/ItemsView";
import styles from "../../ui/itemViews/ListDetail.module.css";
import { type Column, DetailsPane, DetailsTitle, Fact, Facts, ItemName } from "../../ui/itemViews/ListDetailParts";
import { moreThan } from "../../ui/itemViews/listDetailModel";
import { SectionHeading, TypePill, useShowSound } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { getAltoPack, getAltoPacks } from "./altoHost";
import { NO_PACK_RECORDINGS, NO_PACKS, PACK_HINTS, packLabel, SELECT_PACK } from "./altoWords";

const NOUN: [string, string] = ["group", "groups"];
const COLUMNS: Column<AltoPackRow>[] = [
  {
    key: "id",
    title: "ID",
    width: "56px",
    end: true,
    cell: row => <span className={styles.muted}>{row.index}</span>,
  },
  {
    key: "name",
    title: "Name",
    width: "minmax(120px, 1fr)",
    cell: row => <ItemName name={row.name} label={row.label} />,
  },
  {
    key: "files",
    title: "Files",
    width: "56px",
    end: true,
    hint: PACK_HINTS.files,
    cell: row => count(row.resourceCount),
  },
  {
    key: "recordings",
    title: "Recordings",
    width: "84px",
    end: true,
    hint: PACK_HINTS.recordings,
    cell: row => count(row.recordingCount),
  },
];

/** List an Alto collection's resource packs with the files of each pack. */
export function AltoPacksView({ archive }: { archive: ArchiveTab }) {
  return (
    <ItemsView<AltoPackList, AltoPackRow>
      archive={archive}
      view="groups"
      noun={NOUN}
      load={() => getAltoPacks(archive.id)}
      rows={list => list.groups}
      columns={() => COLUMNS}
      pickHint={SELECT_PACK}
      none={() => NO_PACKS}
      pane={(index, version) => (
        <ItemPane<AltoPackDetails>
          identity={`${archive.id}/${index}`}
          version={version}
          load={() => getAltoPack(archive.id, index)}
          noun={NOUN}
          looking="Loading…"
        >
          {details => <PackDetails archive={archive} details={details} />}
        </ItemPane>
      )}
    />
  );
}

function PackDetails({ archive, details }: { archive: ArchiveTab; details: AltoPackDetails }) {
  const actions = useViewActions();
  const showSound = useShowSound(archive.id);
  const more = moreThan(details.sounds.count, details.sounds.first.length);
  return (
    <DetailsPane label={packLabel(details.label)}>
      <DetailsTitle name={details.name} label={details.label} index={details.index}>
        {details.user && (
          <button
            type="button"
            className={panel.button}
            data-small=""
            onClick={() => actions.showEvent(archive.id, { id: null, query: details.user! })}
          >
            Show events
          </button>
        )}
      </DetailsTitle>
      <Facts label="Group">
        <Fact label="Files">{count(details.files.length)}</Fact>
        <Fact label="Recordings">{count(details.sounds.count)}</Fact>
      </Facts>
      <section className={styles.section} aria-label="Files">
        <SectionHeading title="Files" count={details.files.length} hint={PACK_HINTS.packFiles} />
        <table className={styles.table}>
          <colgroup>
            <col />
            <col style={{ width: "22%" }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col" data-align="end">
                Recordings
              </th>
            </tr>
          </thead>
          <tbody>
            {details.files.map(file => (
              <tr key={file.name}>
                <td title={file.name}>{file.name}</td>
                <td data-align="end">
                  {file.recordingCount ? (
                    count(file.recordingCount)
                  ) : (
                    <span className={styles.muted}>Not in this collection</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className={styles.section} aria-label="Recordings">
        <SectionHeading title="Recordings" count={details.sounds.count} />
        {details.sounds.count === 0 ? (
          <p className={styles.aside}>{NO_PACK_RECORDINGS}</p>
        ) : (
          <>
            <ul className={panel.card}>
              {details.sounds.first.map(sound => (
                <li key={sound.soundId} className={panel.cardRow}>
                  <button
                    type="button"
                    className={`${panel.rowButton} ${styles.soundRow}`}
                    disabled={!showSound}
                    data-row=""
                    onClick={() => showSound?.(sound.soundId)}
                  >
                    <span className={styles.soundId}>{sound.soundId}</span>
                    <TypePill type={sound.type} />
                    <span className={styles.soundText}>{sound.name}</span>
                  </button>
                </li>
              ))}
            </ul>
            {more && <p className={styles.more}>{more}.</p>}
          </>
        )}
      </section>
    </DetailsPane>
  );
}
