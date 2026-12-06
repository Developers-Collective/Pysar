import { type ReactNode, useMemo, useRef } from "react";
import type { WaveArchiveSummary, WaveList } from "../../../shared/waves";
import { count } from "../../core/wording/words";
import { WarningIcon } from "../../ui/icons";
import { moveBetweenRows } from "../../ui/panel/PanelParts";
import { ResizableColumn } from "../../ui/panel/ResizableColumn";
import styles from "./WavesView.module.css";
import { archiveShortLabel, archiveTitle, scopeWaves, type WaveScope } from "./wavesModel";
import { ARCHIVE_UNREADABLE, UNUSED_TITLE, unreadableTitle } from "./wavesWords";

interface WaveArchiveListProps {
  archiveId: string;
  list: WaveList;
  scope: WaveScope;
  onScope(scope: WaveScope): void;
}

/**
 * The column of wave archives beside the wave list, under the scopes All
 * waves, Unused and Unreadable. Picking a row shows its waves in the list.
 * Up, Down, Home and End move between the rows.
 *
 * The column starts as wide as its longest name. Dragging its edge resizes
 * it, and a double click on the edge fits it to the names again.
 */
export function WaveArchiveList({ archiveId, list, scope, onScope }: WaveArchiveListProps) {
  const rows = useRef<HTMLDivElement>(null);
  const listId = `wave-archives-${archiveId}`;
  const unused = useMemo(() => scopeWaves(list, "unused").length, [list]);
  const unreadable = useMemo(() => scopeWaves(list, "unreadable").length, [list]);
  const row = (each: WaveScope) => ({ selected: each === scope, onSelect: () => onScope(each) });

  return (
    <ResizableColumn archiveId={archiveId} title="Wave archives" controls={listId} className={styles.column}>
      <div
        ref={rows}
        id={listId}
        className={styles.archives}
        role="listbox"
        aria-label="Wave archives"
        onKeyDown={event => moveBetweenRows(event, rows.current, "[data-scope-row]")}
      >
        <ScopeRow {...row("all")} label="All waves" amount={count(list.waves.length)} />
        {unused > 0 && <ScopeRow {...row("unused")} label="Unused" title={UNUSED_TITLE} amount={count(unused)} />}
        {unreadable > 0 && (
          <ScopeRow
            {...row("unreadable")}
            label="Unreadable"
            title={unreadableTitle(unreadable)}
            mark={<WarningIcon />}
            amount={count(unreadable)}
          />
        )}
        {list.archives.length > 0 && <div className={styles.separator} aria-hidden="true" />}
        {list.archives.map(archive => (
          <ScopeRow
            key={archive.index}
            {...row(archive.index)}
            index={archive.index}
            label={archiveShortLabel(archive)}
            unnamed={!archive.name && !archive.owners.length}
            title={archiveTitle(archive)}
            mark={archive.error && <ArchiveWarning archive={archive} />}
            amount={archive.count === null ? "–" : count(archive.count)}
          />
        ))}
      </div>
    </ResizableColumn>
  );
}

interface ScopeRowProps {
  selected: boolean;
  onSelect(): void;

  /** A wave archive's index, shown muted before its label. */
  index?: number;
  label: string;
  title?: string;

  /** Whether label stands in for a missing name. It then shows muted. */
  unnamed?: boolean;

  /** A mark before the number of waves, like a warning. */
  mark?: ReactNode;

  /** The number of waves, formatted. */
  amount: string;
}

// A row of the column. Focus or a click picks it, like a bank in the Banks
// view's list.
function ScopeRow({ selected, onSelect, index, label, title, unnamed, mark, amount }: ScopeRowProps) {
  return (
    <div
      className={styles.scope}
      role="option"
      aria-selected={selected}
      data-scope-row=""
      tabIndex={selected ? 0 : -1}
      title={title}
      onFocus={onSelect}
      onClick={onSelect}
    >
      {index !== undefined && <span className={styles.scopeIndex}>{index}</span>}
      <span className={styles.scopeName} data-unnamed={unnamed || undefined}>
        {label}
      </span>
      {mark && <span className={styles.warning}>{mark}</span>}
      <span className={styles.scopeCount}>{amount}</span>
    </div>
  );
}

function ArchiveWarning({ archive }: { archive: WaveArchiveSummary }) {
  return (
    <span title={archive.error ?? undefined} aria-label={ARCHIVE_UNREADABLE} role="img">
      <WarningIcon />
    </span>
  );
}
