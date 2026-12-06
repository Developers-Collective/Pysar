// Shared split list-and-details layout for the Groups and Players views.

import { type ReactElement, type ReactNode, useState } from "react";
import { errorMessage } from "../../core/common";
import { SETTLE_MS, useHostFetch } from "../../core/useHostFetch";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { ViewIcon } from "../icons";
import { EmptyState, ViewHeader } from "../panel/PanelParts";
import panel from "../panel/panel.module.css";
import { itemCounts, LIST_HINTS } from "./itemStatusWords";
import styles from "./ListDetail.module.css";
import { type Column, DetailsPane, ItemList, usePicked } from "./ListDetailParts";
import { filterRows, type ItemRow, shownIndex } from "./listDetailModel";
import {
  EDIT_RUNNING,
  filterLabel,
  listFailed,
  type Noun,
  noMatches,
  noneOf,
  showFailed,
  shownOf,
  unavailable,
  unavailableNote,
} from "./listWords";

type ItemView = "groups" | "players";

const capitalize = (word: string): string => word[0]!.toUpperCase() + word.slice(1);

interface ItemsViewProps<L, T extends ItemRow> {
  archive: ArchiveTab;
  view: ItemView;
  noun: Noun;
  heading?: string;
  load(): Promise<L | null>;
  rows(list: L): T[];
  columns(list: L): Column<T>[];
  none(list: L): ReactNode;
  pickHint: string;
  pane(index: number, version: string): ReactNode;
  wide?: boolean;
}

/**
 * Filterable item table with a companion detail pane on the right.
 *
 * Pass heading to override the default plural title (such as "Categories" on
 * JAudio archives), and wide when the detail pane needs extra width.
 */
export function ItemsView<L, T extends ItemRow>({
  archive,
  view,
  noun,
  heading,
  load,
  rows: rowsOf,
  columns,
  none,
  pickHint,
  pane,
  wide,
}: ItemsViewProps<L, T>): ReactElement {
  const [one, many] = noun;
  const named = heading ?? capitalize(many);
  const headingId = `${view}-${archive.id}`;
  const version = `${archive.editRevision}/${archive.dirty}`;

  const list = useHostFetch<L | null>(archive.id, version, load, { settle: SETTLE_MS });
  const [filter, setFilter] = useState("");
  const [picked, pick] = usePicked(view, archive.id);

  const filtering = filter.trim() !== "";
  const items = list.value ? rowsOf(list.value) : [];
  const rows = filterRows(items, filter);
  const index = shownIndex(picked, rows);
  const pickedRow = rows.find(row => row.index === index);
  const shownCount = filtering ? rows.length : null;
  const filteredCount = filtering ? shownOf(rows.length, items.length) : items.length;

  useViewStatus(archive.id, {
    selection: pickedRow ? { id: pickedRow.index, name: pickedRow.label } : null,
    counts: list.value ? itemCounts(items.length, shownCount, noun) : [],
    ...LIST_HINTS,
  });

  const filterField = items.length > 0 && (
    <input
      className={styles.filter}
      type="search"
      placeholder={filterLabel(many)}
      aria-label={filterLabel(many)}
      value={filter}
      spellCheck={false}
      onChange={event => setFilter(event.target.value)}
    />
  );

  const header = (
    <ViewHeader
      id={headingId}
      title={named}
      archive={archive}
      actions={filterField}
      count={list.value ? filteredCount : null}
    />
  );

  if (!list.value) {
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          <UnloadedList view={view} named={named} many={many} missing={list.value === null} error={list.error} />
        </div>
      </section>
    );
  }

  if (items.length === 0) {
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          <EmptyState icon={<ViewIcon view={view} />} title={noneOf(many)}>
            {none(list.value)}
          </EmptyState>
        </div>
      </section>
    );
  }

  return (
    <section className={panel.view} aria-labelledby={headingId}>
      {header}
      <div className={styles.split} data-wide={wide || undefined}>
        <ItemList
          label={named}
          columns={columns(list.value)}
          rows={rows}
          selected={index}
          onSelect={pick}
          empty={noMatches(many)}
        />
        {index !== null ? (
          pane(index, version)
        ) : (
          <DetailsPane label={capitalize(one)}>
            <p className={styles.aside}>{pickHint}</p>
          </DetailsPane>
        )}
      </div>
    </section>
  );
}

interface UnloadedListProps {
  view: ItemView;
  named: string;
  many: string;

  /** Whether the host has no such list for this archive. */
  missing: boolean;
  error: string | null;
}

/** Show why a list has no rows yet: unavailable, failed or still loading. */
function UnloadedList({ view, named, many, missing, error }: UnloadedListProps): ReactElement {
  if (missing) {
    return <EmptyState icon={<ViewIcon view={view} />} title={unavailable(named)} />;
  }

  if (error) {
    return (
      <p className={panel.status} data-error="">
        {listFailed(many, error)}
      </p>
    );
  }

  return (
    <p className={panel.status} role="status">
      Loading…
    </p>
  );
}

interface ItemPaneProps<D> {
  identity: string;
  version: string;
  load(): Promise<D | null>;
  noun: Noun;
  looking: string;
  children(details: D, waiting: boolean, onEdited: (details: D) => void): ReactNode;
}

/**
 * Load and show the picked item's details. The previous item stays shown
 * while the next one loads, so arrowing through rows doesn't flash the pane.
 */
export function ItemPane<D>({ identity, version, load, noun, looking, children }: ItemPaneProps<D>): ReactNode {
  const [one, many] = noun;
  const answer = useHostFetch<D | null>(identity, version, load, { settle: SETTLE_MS, keep: true });

  if (!answer.value || (answer.stale && answer.error)) {
    const waitingText = answer.value === null ? unavailableNote(capitalize(many)) : looking;

    return (
      <DetailsPane label={capitalize(one)} busy>
        {answer.error ? (
          <p className={styles.status} data-error="" role="alert">
            {showFailed(one, answer.error)}
          </p>
        ) : (
          <p className={styles.aside} role="status">
            {waitingText}
          </p>
        )}
      </DetailsPane>
    );
  }

  return children(answer.value, answer.stale || answer.loading, answer.set);
}

type EditAnswer<D> = { error: string } | { details: D; message?: string };

interface EditNote {
  text: string;
  error: boolean;
}

interface ItemEdit<D> {
  busy: boolean;
  note: EditNote | null;

  /**
   * Run send unless an edit is running or the details are stale. Return the
   * error text, or null when the edit worked. Pass quiet to skip the note.
   */
  edit(send: () => Promise<EditAnswer<D>>, quiet?: boolean): Promise<string | null>;
}

/**
 * Serialize item edits one at a time and refuse edits while the shown details
 * are stale or reloading.
 */
export function useItemEdit<D>(waiting: boolean, onEdited: (details: D) => void): ItemEdit<D> {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState<EditNote | null>(null);
  const busy = editing || waiting;

  async function edit(send: () => Promise<EditAnswer<D>>, quiet = false): Promise<string | null> {
    if (busy) {
      return EDIT_RUNNING;
    }

    setEditing(true);
    setNote(null);

    try {
      const result = await send();
      if ("error" in result) {
        if (!quiet) {
          setNote({ text: result.error, error: true });
        }

        return result.error;
      }

      onEdited(result.details);
      if (result.message) {
        setNote({ text: result.message, error: false });
      }

      return null;
    } catch (reason) {
      const text = errorMessage(reason);
      if (!quiet) {
        setNote({ text, error: true });
      }

      return text;
    } finally {
      setEditing(false);
    }
  }

  return { busy, note, edit };
}
