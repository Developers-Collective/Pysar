import { type KeyboardEvent, type ReactElement, type ReactNode, useId } from "react";
import type { GroupDetails } from "../../../shared/groups";
import { count } from "../../core/wording/words";
import { GroupFilesTable } from "./GroupFilesTable";
import { GroupLoadsTable } from "./GroupLoadsTable";
import styles from "./GroupStage.module.css";
import type { GroupTab } from "./groupsModel";
import { FILES_HINT, FILES_HINT_DS, LOADS_HINT, LOADS_HINT_DS } from "./groupsWords";
import type { EntrySelection } from "./useEntrySelection";

/** The picked group's tables and what their rows ask the stage for. */
export interface GroupStageTablesProps {
  archiveId: string;
  details: GroupDetails;
  busy: boolean;
  can: GroupDetails["can"];
  tab: GroupTab;
  onTab(tab: GroupTab): void;
  selection: EntrySelection;

  /** Remove entries of the table tab, given by their entry indexes. */
  onRemove(tab: GroupTab, entries: readonly number[]): void;

  /** Ask which group the entries of the table tab move to. */
  onMove(tab: GroupTab, entries: readonly number[]): void;

  /** Move files one place up (-1) or down (1) in the group. */
  onShift(entries: readonly number[], by: -1 | 1): void;
}

/**
 * The group's files under a heading. Where the console stores load entries
 * (DS, 3DS and Wii U), a tab bar switches between the files and the load
 * entries.
 */
export function GroupStageTables(props: GroupStageTablesProps): ReactElement {
  const { archiveId, details, busy, can, tab, onTab, selection, onRemove, onMove, onShift } = props;
  const id = useId();
  const ds = details.platform === "DS";
  const files = (
    <GroupFilesTable
      archiveId={archiveId}
      details={details}
      busy={busy}
      removable={can.removeFiles}
      selection={selection.files}
      onSelect={rows => selection.select("files", rows)}
      onRemove={entries => onRemove("files", entries)}
      onMove={entries => onMove("files", entries)}
      onShift={onShift}
    />
  );

  if (details.loads === null) {
    return (
      <>
        <div className={styles.bar}>
          <h3 className={styles.barTitle} title={ds ? FILES_HINT_DS : FILES_HINT}>
            Files
          </h3>
          <span className={styles.count}>{count(details.files.length)}</span>
        </div>
        <div className={styles.tableArea}>{files}</div>
      </>
    );
  }

  const tabId = (each: GroupTab) => `${id}-${each}`;
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = tabForKey(event.key, tab);
    if (next) {
      event.preventDefault();
      onTab(next);
      document.getElementById(tabId(next))?.focus();
    }
  };

  return (
    <>
      <div className={styles.bar}>
        <div className={styles.tabs} role="tablist" aria-label="Group contents" onKeyDown={onKeyDown}>
          <TabButton
            id={tabId("files")}
            panel={`${id}-panel`}
            selected={tab === "files"}
            total={details.files.length}
            hint={ds ? FILES_HINT_DS : FILES_HINT}
            onSelect={() => onTab("files")}
          >
            Files
          </TabButton>
          <TabButton
            id={tabId("loads")}
            panel={`${id}-panel`}
            selected={tab === "loads"}
            total={details.loads.length}
            hint={ds ? LOADS_HINT_DS : LOADS_HINT}
            onSelect={() => onTab("loads")}
          >
            Load entries
          </TabButton>
        </div>
      </div>
      <div id={`${id}-panel`} className={styles.tableArea} role="tabpanel" aria-labelledby={tabId(tab)}>
        {tab === "files" ? (
          files
        ) : (
          <GroupLoadsTable
            archiveId={archiveId}
            platform={details.platform}
            loads={details.loads}
            busy={busy}
            removable={can.removeLoads}
            selection={selection.loads}
            onSelect={rows => selection.select("loads", rows)}
            onRemove={entries => onRemove("loads", entries)}
            onMove={entries => onMove("loads", entries)}
          />
        )}
      </div>
    </>
  );
}

// The tab that a key moves to in the bar of two tabs, or null for a key that
// doesn't move.
function tabForKey(key: string, current: GroupTab): GroupTab | null {
  if (key === "Home") {
    return "files";
  }

  if (key === "End") {
    return "loads";
  }

  if (key === "ArrowLeft" || key === "ArrowRight") {
    return current === "files" ? "loads" : "files";
  }

  return null;
}

interface TabButtonProps {
  id: string;
  panel: string;
  selected: boolean;
  total: number;
  hint: string;
  onSelect(): void;
  children: ReactNode;
}

function TabButton({ id, panel, selected, total, hint, onSelect, children }: TabButtonProps): ReactElement {
  return (
    <button
      type="button"
      id={id}
      className={styles.tab}
      role="tab"
      aria-selected={selected}
      aria-controls={panel}
      tabIndex={selected ? 0 : -1}
      title={hint}
      onClick={onSelect}
    >
      {children}
      <span className={styles.tabCount}>{count(total)}</span>
    </button>
  );
}
