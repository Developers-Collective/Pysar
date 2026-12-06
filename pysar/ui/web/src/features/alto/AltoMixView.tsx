import type { AltoMixDetails, AltoMixKind, AltoMixList, AltoMixRow, AltoSend } from "../../../shared/altoStructure";
import { count } from "../../core/wording/words";
import { viewName } from "../../core/workspace/sidebarState";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewActions } from "../../core/workspace/viewActions";
import { ItemPane, ItemsView } from "../../ui/itemViews/ItemsView";
import styles from "../../ui/itemViews/ListDetail.module.css";
import { type Column, DetailsPane, DetailsTitle, Fact, Facts, ItemName } from "../../ui/itemViews/ListDetailParts";
import { moreThan } from "../../ui/itemViews/listDetailModel";
import { SectionHeading } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { getAltoMix, getAltoMixItem } from "./altoHost";
import { decibels } from "./altoStructureModel";
import { duckTitle, MIX_HINTS, NO_DIRECT_EVENTS, NO_MIX, SELECT_MIX, sendTitle } from "./altoWords";

const NOUN: [string, string] = ["group or bus", "groups or buses"];
const KINDS: Record<AltoMixKind, string> = { folder: "Folder", group: "Group", bus: "Bus" };
const COLUMNS: Column<AltoMixRow>[] = [
  {
    key: "name",
    title: "Name",
    width: "minmax(120px, 1fr)",
    cell: row => (
      <span title={row.path}>
        <ItemName name={row.name} label={row.label} />
      </span>
    ),
  },
  {
    key: "kind",
    title: "Kind",
    width: "70px",
    cell: row => <span className={styles.kindText}>{KINDS[row.kind]}</span>,
  },
  {
    key: "events",
    title: "Events",
    width: "70px",
    end: true,
    hint: MIX_HINTS.events,
    cell: row => (row.events === null ? <span className={styles.muted}>–</span> : count(row.events)),
  },
];

/** Show the mix routing read from an Alto collection. */
export function AltoMixView({ archive }: { archive: ArchiveTab }) {
  return (
    <ItemsView<AltoMixList, AltoMixRow>
      archive={archive}
      view="players"
      noun={NOUN}
      heading={viewName("players", archive.family)}
      load={() => getAltoMix(archive.id)}
      rows={list => list.players}
      columns={() => COLUMNS}
      pickHint={SELECT_MIX}
      none={() => NO_MIX}
      pane={(index, version) => (
        <ItemPane<AltoMixDetails>
          identity={`${archive.id}/${index}`}
          version={version}
          load={() => getAltoMixItem(archive.id, index)}
          noun={NOUN}
          looking="Loading…"
        >
          {details => <MixDetails archive={archive} details={details} />}
        </ItemPane>
      )}
    />
  );
}

function MixDetails({ archive, details }: { archive: ArchiveTab; details: AltoMixDetails }) {
  return (
    <DetailsPane label={`${KINDS[details.kind]} ${details.label}`}>
      <DetailsTitle name={details.name} label={details.label} index={details.index} />
      {details.kind === "bus" ? <BusFacts details={details} /> : <GroupFacts archive={archive} details={details} />}
    </DetailsPane>
  );
}

function Sends({ sends }: { sends: AltoSend[] }) {
  return (
    <>
      {sends.map(send => (
        <span key={send.name} className={styles.tag} title={sendTitle(decibels(send.volume))}>
          {send.name}
          {send.volume !== 1 && ` ${decibels(send.volume)}`}
        </span>
      ))}
    </>
  );
}

function BusFacts({ details }: { details: Extract<AltoMixDetails, { kind: "bus" }> }) {
  return (
    <Facts label="Bus">
      <Fact label="Kind">Bus</Fact>
      {details.channels !== null && <Fact label="Channels">{details.channels}</Fact>}
      {details.volume !== null && <Fact label="Volume">{decibels(details.volume)}</Fact>}
      <Fact label="Effects">
        {details.effects.length ? (
          details.effects.map(effect => (
            <span key={effect} className={styles.tag}>
              {effect}
            </span>
          ))
        ) : (
          <span className={styles.aside}>None</span>
        )}
      </Fact>
      <Fact label="Sends to">
        {details.sends.length ? <Sends sends={details.sends} /> : <span className={styles.aside}>None</span>}
      </Fact>
      <Fact label="Receives from">
        {details.sources.length ? (
          details.sources.map(source => (
            <span key={`${source.kind}/${source.name}`} className={styles.tag}>
              {source.name}
            </span>
          ))
        ) : (
          <span className={styles.aside}>None</span>
        )}
      </Fact>
    </Facts>
  );
}

function GroupFacts({
  archive,
  details,
}: {
  archive: ArchiveTab;
  details: Extract<AltoMixDetails, { kind: "folder" | "group" }>;
}) {
  const actions = useViewActions();
  const more = moreThan(details.eventCount, details.events.length);
  return (
    <>
      <Facts label="Group">
        <Fact label="Kind">{KINDS[details.kind]}</Fact>
        <Fact label="Path">{details.path}</Fact>
        {details.children.length > 0 && (
          <Fact label="Holds">
            {details.children.map(child => (
              <span key={child} className={styles.tag}>
                {child}
              </span>
            ))}
          </Fact>
        )}
        <Fact label="Sends to" hint={MIX_HINTS.sends}>
          {details.sends.length ? <Sends sends={details.sends} /> : <span className={styles.aside}>None</span>}
        </Fact>
        {details.ducking.length > 0 && (
          <Fact label="Ducked by" hint={MIX_HINTS.ducking}>
            {details.ducking.map(duck => (
              <span key={duck.preset} className={styles.tag} title={duckTitle(duck.duckIn ?? 0, duck.duckOut ?? 0)}>
                {duck.preset} {duck.volume !== null ? decibels(duck.volume) : ""}
              </span>
            ))}
          </Fact>
        )}
        {details.pauses.length > 0 && (
          <Fact label="Paused by">
            {details.pauses.map(pause => (
              <span key={pause} className={styles.tag}>
                {pause}
              </span>
            ))}
          </Fact>
        )}
      </Facts>
      <section className={styles.section} aria-label="Events">
        <SectionHeading
          title="Events"
          count={details.pending ? null : details.eventCount}
          actions={
            details.eventCount > 0 && (
              <button
                type="button"
                className={panel.button}
                data-small=""
                onClick={() => actions.showEvent(archive.id, { id: null, query: details.name })}
              >
                Show events
              </button>
            )
          }
        />
        {details.pending ? (
          <p className={styles.aside} role="status">
            Loading…
          </p>
        ) : details.eventCount === 0 ? (
          <p className={styles.aside}>{NO_DIRECT_EVENTS}</p>
        ) : (
          <>
            <ul className={panel.card}>
              {details.events.map(event => (
                <li key={event.index} className={panel.cardRow}>
                  <button
                    type="button"
                    className={`${panel.rowButton} ${styles.soundRow}`}
                    data-row=""
                    onClick={() =>
                      actions.showEvent(archive.id, {
                        id: `s${event.index}`,
                        query: `${event.key} ${event.user}`,
                      })
                    }
                  >
                    <span className={styles.soundText}>{event.key}</span>
                    <span className={styles.muted}>{event.user}</span>
                  </button>
                </li>
              ))}
            </ul>
            {more && <p className={styles.more}>{more}.</p>}
          </>
        )}
      </section>
    </>
  );
}
