import { useEffect, useState } from "react";
import type { AltoEvents } from "../../../shared/altoEvents";
import type { AltoUnavailable, SoundEventList, SoundEventRow } from "../../../shared/altoStructure";
import { errorMessage } from "../../core/common";
import { SETTLE_MS } from "../../core/useHostFetch";
import { count } from "../../core/wording/words";
import { archiveCache } from "../../core/workspace/archiveCaches";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { ViewIcon } from "../../ui/icons";
import { itemCounts, LIST_HINTS } from "../../ui/itemViews/itemStatusWords";
import list from "../../ui/itemViews/ListDetail.module.css";
import { type Column, DetailsPane, ItemList } from "../../ui/itemViews/ListDetailParts";
import { EmptyState, ViewHeader } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { PENDING_MS } from "./altoEventModel";
import { getAltoEvents, getSoundEvents } from "./altoHost";
import { takeFocus } from "./altoStructureModel";
import {
  EVENT_HINTS,
  listFailed,
  NO_MATCHES,
  noMusicEvent,
  OPEN_SOUND_FOLDER,
  SELECT_EVENT,
  shownOf,
} from "./altoWords";
import { EventPane } from "./EventPane";
import { SoundEventPane } from "./SoundEventPane";

const EVENT_ROWS = 400;
type Row = SoundEventRow & { index: number; label: string };
const COLUMNS: Column<Row>[] = [
  {
    key: "name",
    title: "Name",
    width: "minmax(120px, 1fr)",
    cell: row => (
      <>
        <span className={list.cellText} title={row.name}>
          {row.name}
        </span>
        {row.kind === "music" && <span className={list.tag}>BGM</span>}
      </>
    ),
  },
  {
    key: "user",
    title: "User",
    width: "minmax(100px, .8fr)",
    optional: true,
    hint: EVENT_HINTS.user,
    cell: row => (
      <span className={`${list.cellText} ${list.muted}`} title={row.user}>
        {row.user}
      </span>
    ),
  },
  {
    key: "recordings",
    title: "Recordings",
    width: "84px",
    end: true,
    hint: EVENT_HINTS.recordings,
    cell: row => count(row.recordings),
  },
];

// The search and the selected event of each archive. The view restores them
// when it shows again.
const remembered = archiveCache<{ query: string; id: string | null }>();

/**
 * List an Alto collection's events with a search field. The selected
 * event shows in a pane beside the list.
 */
export function EventsView({ archive }: { archive: ArchiveTab }) {
  const [state, setState] = useState(() => {
    const focus = takeFocus(archive.id);
    return focus ?? remembered.get(archive.id) ?? { query: "", id: null };
  });
  const { query, id } = state;
  useEffect(() => {
    remembered.set(archive.id, state);
  }, [archive.id, state]);
  const [answer, setAnswer] = useState<{ query: string; value: SoundEventList | AltoUnavailable } | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;

    // The first request goes out at once. Later requests wait a moment.
    // Typing in the search field then sends one request, not one per key.
    const timer = window.setTimeout(
      () => {
        void getSoundEvents(archive.id, query, EVENT_ROWS).then(
          value => {
            if (!live) {
              return;
            }

            setAnswer({ query, value });
            setError("");
            if (value.pending) {
              window.setTimeout(() => {
                if (live) {
                  setTick(next => next + 1);
                }
              }, PENDING_MS);
            }
          },
          reason => {
            if (live) {
              setError(errorMessage(reason));
            }
          },
        );
      },
      answer ? SETTLE_MS * 2 : 0,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [archive.id, query, tick]);
  const value = answer?.value;
  const listed = value && value.rows ? value : null;
  const rows: Row[] = listed ? listed.rows.map((row, index) => ({ ...row, index, label: row.name })) : [];
  const picked = rows.find(row => row.id === id) ?? (id === null ? rows[0] : undefined);
  const shownId = picked?.id ?? id;
  const headingId = `events-${archive.id}`;
  useViewStatus(archive.id, {
    selection: picked ? { id: null, name: picked.name } : null,
    counts: listed
      ? itemCounts(listed.total, listed.matched !== listed.total || query.trim() ? listed.matched : null, [
          "event",
          "events",
        ])
      : [],
    ...LIST_HINTS,
  });
  const search = (
    <input
      className={list.filter}
      type="search"
      placeholder="Filter events"
      aria-label="Filter events"
      value={query}
      spellCheck={false}
      onChange={event => setState({ query: event.target.value, id: null })}
    />
  );
  const count = listed
    ? listed.matched > rows.length || query.trim()
      ? shownOf(listed.matched, listed.total)
      : listed.total
    : null;
  const header = <ViewHeader id={headingId} title="Events" archive={archive} count={count} actions={search} />;
  if (!listed) {
    const unavailable = value && !value.pending ? (value as AltoUnavailable) : null;
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          {error ? (
            <p className={panel.status} data-error="">
              {listFailed(error)}
            </p>
          ) : unavailable ? (
            <EmptyState icon={<ViewIcon view="events" />} title="No events">
              {unavailable.error ?? OPEN_SOUND_FOLDER}
            </EmptyState>
          ) : (
            <p className={panel.status} role="status">
              Loading…
            </p>
          )}
        </div>
      </section>
    );
  }
  return (
    <section className={panel.view} aria-labelledby={headingId}>
      {header}
      <div className={list.split}>
        <ItemList
          label="Events"
          columns={COLUMNS}
          rows={rows}
          selected={picked ? picked.index : null}
          onSelect={index => setState({ query, id: rows[index]?.id ?? null })}
          empty={NO_MATCHES}
        />
        {shownId?.startsWith("s") ? (
          <SoundEventPane key={shownId} archive={archive} index={Number(shownId.slice(1))} />
        ) : shownId?.startsWith("m") && picked ? (
          <MusicPane key={shownId} archive={archive} name={picked.name} />
        ) : (
          <DetailsPane label="Event">
            <p className={list.aside}>{SELECT_EVENT}</p>
          </DetailsPane>
        )}
      </div>
    </section>
  );
}

/** A BGM event's pane. Its properties come from the game's BGM catalog. */
function MusicPane({ archive, name }: { archive: ArchiveTab; name: string }) {
  const [catalog, setCatalog] = useState<AltoEvents | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void getAltoEvents(archive.id).then(
      value => {
        if (current) {
          setCatalog(value);
        }
      },
      reason => {
        if (current) {
          setError(String(reason));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [archive.id]);
  const event = catalog?.events.find(each => each.name === name);
  if (error || catalog?.error) {
    return (
      <DetailsPane label="BGM event">
        <p className={list.status} data-error="" role="alert">
          {error || catalog?.error}
        </p>
      </DetailsPane>
    );
  }

  if (!catalog) {
    return (
      <DetailsPane label="BGM event" busy>
        <p className={list.aside} role="status">
          Loading…
        </p>
      </DetailsPane>
    );
  }

  if (!event) {
    return (
      <DetailsPane label="BGM event">
        <p className={list.aside}>{noMusicEvent(name)}</p>
      </DetailsPane>
    );
  }

  return <EventPane archive={archive} event={event} globals={catalog.globals} />;
}
