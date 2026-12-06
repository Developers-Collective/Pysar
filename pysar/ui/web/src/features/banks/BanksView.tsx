// Banks view: the bank list and the program column on the left and the
// picked program's stage in the center. The stage shows the region map over
// the keys and the region table under them. The right Details sidebar shows
// the picked region and its program and bank.

import { useEffect, useMemo, useRef, useState } from "react";
import { currentPlatform } from "../../core/commands/commandTable";
import { archiveCache } from "../../core/workspace/archiveCaches";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { BankIcon, PlusIcon } from "../../ui/icons";
import { NO_LIST_EDITS, type RowActions, rowKey } from "../../ui/itemViews/listRowActions";
import { deleteTitle, type Noun, newItemLabel } from "../../ui/itemViews/listWords";
import { ReplacementSheet } from "../../ui/itemViews/ReplacementSheet";
import { useListEdits } from "../../ui/itemViews/useListEdits";
import { useRowDrag } from "../../ui/itemViews/useRowDrag";
import { inlineError } from "../../ui/notify/ErrorDetails";
import { EmptyState, moveBetweenRows, ViewHeader } from "../../ui/panel/PanelParts";
import panel from "../../ui/panel/panel.module.css";
import { ResizableColumn } from "../../ui/panel/ResizableColumn";
import { ViewFilter } from "../../ui/panel/ViewFilter";
import { useOpenSidebarOnce } from "../../ui/sidebar/Sidebar";
import { BankListRow, type MenuPoint } from "./BankRows";
import styles from "./BanksView.module.css";
import { BankWorkspace } from "./BankWorkspace";
import { bankListHost, renameBank } from "./bankHost";
import { DEFAULT_SORT, filterBanks, sortBanks } from "./banksModel";
import {
  bankCounts,
  bankHints,
  banksFailed,
  FILTER_LABEL,
  noBankMatch,
  noBankTakes,
  SELECT_BANK,
  shownOf,
  soundsNeedBank,
} from "./banksWords";
import { useBankList } from "./useBankData";

/** Props for the archive's Banks view. */
export interface BanksViewProps {
  archive: ArchiveTab;
}

interface KeptBankView {
  query: string;
  selected: number | null;
}

const kept = archiveCache<KeptBankView>();

const NOUN: Noun = ["bank", "banks"];

/** The Banks view: an archive's banks and an editor for the picked bank. */
export function BanksView({ archive }: BanksViewProps) {
  return <ArchiveBanks key={archive.id} archive={archive} />;
}

function ArchiveBanks({ archive }: BanksViewProps) {
  const { list, error } = useBankList(archive);
  const remembered = kept.get(archive.id);
  const [query, setQuery] = useState(remembered?.query ?? "");
  const [selected, setSelected] = useState<number | null>(remembered?.selected ?? null);
  const [programsPlace, setProgramsPlace] = useState<HTMLDivElement | null>(null);
  const [bankMenu, setBankMenu] = useState<MenuPoint | null>(null);

  // The ID of the bank whose name is being edited, like a new bank's.
  const [renaming, setRenaming] = useState<number | null>(null);
  const bankList = useRef<HTMLDivElement>(null);
  const headingId = `banks-${archive.id}`;
  const listId = `bank-list-${archive.id}`;

  useOpenSidebarOnce("right");

  useEffect(() => {
    kept.set(archive.id, { query, selected });
  }, [archive.id, query, selected]);

  const banks = list?.banks;
  const shown = useMemo(() => (banks ? sortBanks(filterBanks(banks, query), DEFAULT_SORT) : []), [banks, query]);

  const picked = banks?.find(row => row.index === selected) ?? shown[0] ?? null;
  const pickedIndex = picked?.index ?? null;
  const focusIndex = shown.some(row => row.index === pickedIndex) ? pickedIndex : (shown[0]?.index ?? null);

  // Persist fallback selection so typing in the filter does not shift the
  // active bank onto whichever row sorts first.
  useEffect(() => {
    if (picked && picked.index !== selected) {
      setSelected(picked.index);
    }
  }, [picked, selected]);

  // An edit can move the picked bank. The keys then go on from its row.
  useEffect(() => {
    const list = bankList.current;
    const row = list?.querySelector<HTMLElement>('[data-bank-row][aria-selected="true"]');
    if (row && list?.contains(document.activeElement) && document.activeElement !== row) {
      row.scrollIntoView({ block: "nearest" });
      row.focus();
    }
  }, [pickedIndex, shown]);

  const listed = Boolean(banks?.length);
  useEffect(() => {
    if (listed) {
      bankList.current?.querySelector<HTMLElement>('[data-bank-row][aria-selected="true"]')?.scrollIntoView({
        block: "nearest",
      });
    }
  }, [listed]);

  const total = banks?.length ?? archive.summary.bank_count;
  const count = query.trim() && banks ? shownOf(shown.length, total) : total;
  const programs = useMemo(() => banks?.reduce((sum, row) => sum + (row.programs ?? 0), 0) ?? 0, [banks]);

  // A pick by the user ends a rename. Naming a bank picks it first.
  const pick = (index: number) => {
    setRenaming(null);
    setSelected(index);
  };
  const rename = (index: number) => {
    setSelected(index);
    setRenaming(index);
  };

  const can = (!archive.readOnly && list?.can) || NO_LIST_EDITS;
  const edits = useListEdits({
    archiveId: archive.id,
    names: NOUN,
    revision: list?.editRevision ?? null,
    total: banks?.length ?? 0,
    host: bankListHost(archive.id),
    onSelect: pick,
    onAdded: rename,
  });

  // A bank moves only while the list shows every bank. It lists them in ID
  // order, so a place in it is then the ID a moved bank gets.
  const ordered = !query.trim();
  const rowActions = (index: number): RowActions => ({
    can,
    one: NOUN[0],
    index,
    total: banks?.length ?? 0,
    ordered,
    onAdd: edits.add,
    onRename: () => rename(index),
    onMove: to => edits.move(index, to),
    onDelete: () => edits.remove(index),
  });
  const drag = useRowDrag(bankList, "[data-bank-row]", can.move && ordered, edits.move);

  // Resolves with the refusal for the name field, or with null once renamed.
  async function applyRename(index: number, name: string): Promise<string | null> {
    if (!list) {
      return null;
    }

    try {
      const answer = await renameBank(archive.id, index, name, list.editRevision);
      return "error" in answer ? answer.error : null;
    } catch (reason) {
      return inlineError(reason).message;
    }
  }

  useViewStatus(archive.id, {
    selection: picked && { id: picked.index, name: picked.name },
    counts: bankCounts(total, programs, query.trim() && banks ? shown.length : null),
    ...bankHints(currentPlatform(), can),
  });

  const add = can.add && (
    <button
      type="button"
      className={panel.iconButton}
      aria-label={newItemLabel(NOUN[0])}
      title={newItemLabel(NOUN[0])}
      disabled={edits.busy}
      onClick={edits.add}
    >
      <PlusIcon />
    </button>
  );

  // The bank whose delete waits for the bank that its sounds play instead.
  const leaving = edits.pending && banks?.find(row => row.index === edits.pending?.index);
  const heirs = leaving ? (banks ?? []).filter(row => row.index !== leaving.index) : [];
  const sheet = edits.pending && leaving && (
    <ReplacementSheet
      title={deleteTitle(leaving.name)}
      message={heirs.length ? soundsNeedBank(edits.pending.users) : noBankTakes(edits.pending.users)}
      choiceLabel="Replace with"
      choices={heirs.map(row => ({ index: row.index, label: row.name }))}
      onDelete={edits.confirm}
      onClose={edits.cancel}
    />
  );

  const filter = banks && banks.length > 0 && (
    <ViewFilter
      value={query}
      placeholder="Filter banks"
      label={FILTER_LABEL}
      onChange={setQuery}
      onDown={() => bankList.current?.querySelector<HTMLElement>("[data-bank-row][tabindex='0']")?.focus()}
    />
  );

  const actions = (filter || add) && (
    <>
      {filter}
      {add}
    </>
  );
  const header = (
    <ViewHeader id={headingId} title="Banks" count={count} archive={archive} actions={actions || undefined} />
  );

  if (list === undefined || list === null || !banks?.length) {
    return (
      <section className={panel.view} aria-labelledby={headingId}>
        {header}
        <div className={panel.body}>
          {list === null ? (
            <EmptyState icon={<BankIcon />} title="Banks unavailable" />
          ) : error ? (
            <p className={panel.status} data-error="" role="alert">
              {banksFailed(error)}
            </p>
          ) : list === undefined ? (
            <p className={panel.status} role="status">
              Loading…
            </p>
          ) : (
            <EmptyState icon={<BankIcon />} title="No banks">
              {can.add && (
                <button type="button" className={panel.button} data-small="" onClick={edits.add}>
                  New bank
                </button>
              )}
            </EmptyState>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className={panel.view} aria-labelledby={headingId}>
      {header}
      <div className={styles.layout}>
        <div className={styles.navigator}>
          <ResizableColumn archiveId={archive.id} title="Banks" controls={listId} className={styles.banksColumn}>
            <div
              ref={bankList}
              id={listId}
              className={styles.banks}
              role="listbox"
              aria-label="Banks"
              onKeyDown={event => moveBetweenRows(event, bankList.current, "[data-bank-row]")}
              {...drag.handlers}
            >
              {shown.map((row, at) => (
                <BankListRow
                  key={row.index}
                  row={row}
                  selected={row.index === pickedIndex}
                  focusable={row.index === focusIndex}
                  drop={drag.mark(at, shown.length)}
                  dragging={drag.dragged(at)}
                  onSelect={() => {
                    // Focus on the picked bank's row isn't a new pick. It
                    // leaves a rename of that bank alone.
                    if (row.index !== pickedIndex) {
                      pick(row.index);
                    }
                  }}
                  onMenu={at => {
                    if (row.index !== pickedIndex) {
                      pick(row.index);
                    }

                    setBankMenu(at);
                  }}
                  onKey={event => rowKey(event, rowActions(row.index))}
                />
              ))}
              {!shown.length && <p className={styles.message}>{noBankMatch(query.trim())}</p>}
            </div>
          </ResizableColumn>
          <div ref={setProgramsPlace} className={styles.programsPlace} />
        </div>
        {picked ? (
          <BankWorkspace
            archive={archive}
            row={picked}
            programsPlace={programsPlace}
            bankMenu={bankMenu}
            onBankMenuClose={() => setBankMenu(null)}
            rename={{
              can: can.rename,
              active: renaming === picked.index,
              onActive: active => setRenaming(active ? picked.index : null),
              apply: name => applyRename(picked.index, name),
            }}
            rowActions={rowActions(picked.index)}
          />
        ) : (
          <div className={styles.workspace}>
            <p className={`${panel.status} ${styles.status}`}>{SELECT_BANK}</p>
          </div>
        )}
      </div>
      {sheet}
    </section>
  );
}
