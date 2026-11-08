import { useState, type ReactNode } from "react";
import { ViewIcon } from "../icons";
import { EmptyState, ViewHeader } from "../sidebar/PanelParts";
import panel from "../sidebar/panel.module.css";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { errorMessage } from "../common";
import { DetailsPane, ItemList, usePicked, type Column } from "./ListDetailParts";
import { filterRows, shownIndex } from "./listDetailModel";
import { SETTLE_MS, useHostFetch } from "./useHostFetch";
import styles from "./ListDetail.module.css";

// Shared list-and-details layout for the Groups and Players views (GroupsView.tsx,
// PlayersView.tsx). Edits to the picked item go one at a time.

/** Singular and plural, like ["group", "groups"] */
type Noun = [one: string, many: string];

const title = (word: string) => word[0]!.toUpperCase() + word.slice(1);

/** The archive's items in a filterable list, with pane() showing the picked one beside it.
    none explains what such items are for an archive without any. heading replaces the view's title, which is the
    plural noun otherwise. wide gives the pane as much room as the list. */
export function ItemsView<L, T extends { index: number; label: string }>({ archive, view, noun, heading, load, rows: rowsOf, columns, none, pickHint, pane, wide }: {
  archive: ArchiveTab; view: "groups" | "players"; noun: Noun; heading?: string; load(): Promise<L | null>; rows(list: L): T[];
  columns(list: L): Column<T>[]; none(list: L): ReactNode; pickHint: string; pane(index: number, version: string): ReactNode; wide?: boolean;
}) {
  const [one, many] = noun;
  const named = heading ?? title(many);
  const headingId = `${view}-${archive.id}`;
  const version = `${archive.editRevision}/${archive.safeMode}/${archive.dirty}`;
  const list = useHostFetch<L | null>(archive.id, version, load, { settle: SETTLE_MS });
  const [filter, setFilter] = useState("");
  const [picked, pick] = usePicked(view, archive.id);
  const items = list.value ? rowsOf(list.value) : [];
  const rows = filterRows(items, filter);
  const index = shownIndex(picked, rows);
  const filterField = items.length > 0 && <input className={styles.filter} type="search" placeholder={`Filter ${many}`} aria-label={`Filter ${many}`}
    value={filter} spellCheck={false} onChange={event => setFilter(event.target.value)} />;
  const header = <ViewHeader id={headingId} title={named} archive={archive} actions={filterField}
    count={list.value ? (filter.trim() ? `${rows.length.toLocaleString("en-US")} of ${items.length.toLocaleString("en-US")}` : items.length) : null} />;

  if (!list.value) {
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      {list.value === null ? <EmptyState icon={<ViewIcon view={view} />} title={`${named} unavailable`} />
        : list.error ? <p className={panel.status} data-error="">Couldn't list the {many}: {list.error}</p>
          : <p className={panel.status} role="status">Loading…</p>}
    </div></section>;
  }
  if (!items.length) {
    return <section className={panel.view} aria-labelledby={headingId}>{header}<div className={panel.body}>
      <EmptyState icon={<ViewIcon view={view} />} title={`No ${many}`}>
        {none(list.value)}
      </EmptyState>
    </div></section>;
  }
  return <section className={panel.view} aria-labelledby={headingId}>
    {header}
    <div className={styles.split} data-wide={wide || undefined}>
      <ItemList label={named} columns={columns(list.value)} rows={rows} selected={index} onSelect={pick}
        empty={`No matching ${many}.`} />
      {index !== null ? pane(index, version)
        : <DetailsPane label={title(one)}><p className={styles.aside}>{pickHint}</p></DetailsPane>}
    </div>
  </section>;
}

/** Details of the picked item. The previous item's details stay while these load. looking is
    the loading text. */
export function ItemPane<D>({ identity, version, load, noun, looking, children }: {
  identity: string; version: string; load(): Promise<D | null>; noun: Noun; looking: string;
  children(details: D, waiting: boolean, onEdited: (details: D) => void): ReactNode;
}) {
  const [one, many] = noun;
  const answer = useHostFetch<D | null>(identity, version, load, { settle: SETTLE_MS, keep: true });
  if (!answer.value || (answer.stale && answer.error)) {
    return <DetailsPane label={title(one)} busy>
      {answer.error ? <p className={styles.status} data-error="" role="alert">Couldn't show the {one}: {answer.error}</p>
        : <p className={styles.aside} role="status">{answer.value === null ? `${title(many)} unavailable.` : looking}</p>}
    </DetailsPane>;
  }
  return children(answer.value, answer.stale || answer.loading, answer.set);
}

/** The host's reply to an edit: an error, or the updated details */
type EditAnswer<D> = { error: string } | { details: D; message?: string };

/** Edits the shown item, one edit at a time. Edits are refused while waiting because the
    shown details may be stale or another item's. */
export function useItemEdit<D>(waiting: boolean, onEdited: (details: D) => void) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const busy = editing || waiting;

  /** Sends an edit. Resolves with the error, or null. With quiet the caller shows the error. */
  async function edit(send: () => Promise<EditAnswer<D>>, quiet = false): Promise<string | null> {
    if (busy) return "An edit is in progress. Wait for it to finish.";
    setEditing(true);
    setNote(null);
    try {
      const result = await send();
      if ("error" in result) { if (!quiet) setNote({ text: result.error, error: true }); return result.error; }
      onEdited(result.details);
      if (result.message) setNote({ text: result.message, error: false });
      return null;
    } catch (reason) {
      const text = errorMessage(reason);
      if (!quiet) setNote({ text, error: true });
      return text;
    } finally {
      setEditing(false);
    }
  }

  return { busy, note, edit };
}
