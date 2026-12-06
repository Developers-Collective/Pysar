import type { CSSProperties, ReactElement } from "react";
import type { GroupDetails, GroupFileRow } from "../../../shared/groups";
import { FILE_KINDS } from "../../ui/itemViews/listDetailModel";
import { canShift } from "../../ui/itemViews/rowSelection";
import { formatBytes } from "../details/useSoundDetails";
import styles from "./GroupTables.module.css";
import { GROUP_FILE_DRAG, type GroupFileDrag } from "./groupFileDrag";
import { FILE_DRAG_HINT, FOR_TITLE, fileSize, NO_FILES, OWN_FILE_DATA, sharesWavesTitle } from "./groupsWords";
import { type EntrySelect, type EntryTable, useEntryTable } from "./useEntryTable";
import { useGroupEntryMenu } from "./useGroupEntryMenu";

/** A table's inline style with its column tracks for the CSS grid. */
export interface TableStyle extends CSSProperties {
  "--columns": string;
}

/**
 * The picked group's files, the selected ones and what the table asks for.
 * Every action names its files by their indexes among the group's entries.
 */
export interface GroupFilesTableProps extends EntrySelect {
  archiveId: string;
  details: GroupDetails;
  busy: boolean;
  removable: boolean;
  onRemove(entries: readonly number[]): void;

  /** Ask which group the files move to. */
  onMove(entries: readonly number[]): void;

  /** Move the files one place up (-1) or down (1) in the group. */
  onShift(entries: readonly number[], by: -1 | 1): void;
}

/**
 * The files a group has the game load: their kind, name, ID and size. On
 * consoles other than the Wii, a column also names the loaded item that needs
 * each file.
 *
 * Files that the group stores can be selected, several at once. A row's menu,
 * its keys and a drag apply to the whole selection when the row is part of
 * it.
 */
export function GroupFilesTable(props: GroupFilesTableProps): ReactElement {
  const { details, busy, removable, selection, onSelect } = props;
  const selectable = removable ? details.files.flatMap(file => (file.entry === null ? [] : [file.entry])) : [];
  const table = useEntryTable({ selection, onSelect }, selectable, busy);

  if (!details.files.length) {
    return <p className={styles.empty}>{NO_FILES}</p>;
  }

  const needs = details.platform !== "Wii";
  const tracks = ["124px", "minmax(180px, 1.8fr)", "52px", needs && "minmax(110px, 1fr)", "84px", removable && "30px"];
  const style: TableStyle = { "--columns": tracks.filter(Boolean).join(" ") };

  return (
    <>
      <div
        ref={table.ref}
        className={styles.table}
        role="table"
        aria-label="Files"
        aria-multiselectable={selectable.length > 0 || undefined}
        style={style}
        onKeyDown={table.onKeyDown}
      >
        <div className={styles.head} role="row">
          <span role="columnheader">Kind</span>
          <span role="columnheader">File</span>
          <span role="columnheader" data-align="end" aria-label="ID">
            #
          </span>
          {needs && (
            <span role="columnheader" title={FOR_TITLE}>
              For
            </span>
          )}
          <span role="columnheader" data-align="end">
            Size
          </span>
          {removable && <span role="columnheader" aria-label="Actions" />}
        </div>
        {details.files.map((file, at) => (
          <FileRow
            key={`${file.entry ?? "loaded"}/${file.id}/${at}`}
            {...props}
            file={file}
            needs={needs}
            table={table}
          />
        ))}
      </div>
      {details.files.some(file => file.copy) && <p className={styles.footnote}>{OWN_FILE_DATA}</p>}
    </>
  );
}

interface FileRowProps extends GroupFilesTableProps {
  file: GroupFileRow;

  /** Whether the table has the column for the loaded item that needs it. */
  needs: boolean;
  table: EntryTable;
}

// DS files are derived from load entries. Their edits belong on the load
// entry so the stored flags and the displayed files stay consistent.
function FileRow(props: FileRowProps): ReactElement {
  const { archiveId, details, file, needs, busy, removable, selection, table } = props;
  const { entry } = file;
  const editable = removable && entry !== null;
  const selected = entry !== null && selection.rows.includes(entry);

  // What the row's actions apply to once the row is claimed.
  const acted = selected || entry === null ? selection.rows : [entry];
  const claim = (): readonly number[] => (entry === null ? [] : table.claim(entry));
  const actions = useGroupEntryMenu({
    name: file.name,
    busy,
    onClaim: claim,
    onRemove: () => props.onRemove(claim()),
    onMove: () => props.onMove(claim()),
    shift: {
      up: canShift(details.files.length, acted, -1),
      down: canShift(details.files.length, acted, 1),
      run: by => props.onShift(claim(), by),
    },
  });

  return (
    <div
      className={styles.row}
      role="row"
      data-entry-row=""
      data-entry={editable ? entry : undefined}
      aria-selected={editable ? selected : undefined}
      tabIndex={0}
      draggable={editable && !busy}
      title={editable ? FILE_DRAG_HINT : undefined}
      onClick={event => {
        if (editable && entry !== null) {
          table.press(event, entry);
        }
      }}
      onContextMenu={editable ? actions.onContextMenu : undefined}
      onKeyDown={editable ? actions.onKeyDown : undefined}
      onDragStart={event => {
        const drag: GroupFileDrag = {
          archiveId,
          group: details.index,
          entries: [...claim()],
          revision: details.editRevision,
        };
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(GROUP_FILE_DRAG, JSON.stringify(drag));
      }}
    >
      <span role="cell" className={styles.muted}>
        {FILE_KINDS[file.kind] ?? file.kind}
      </span>
      <span role="cell" title={file.name}>
        <span className={styles.text}>{file.name}</span>
        {file.copy && <span className={styles.tag}>own copy</span>}
        {file.waves !== null && <span className={styles.tag}>with waves</span>}
        {file.sharesWaves && (
          <span className={styles.tag} title={sharesWavesTitle(file.sharesWaves)}>
            shared waves
          </span>
        )}
      </span>
      <span role="cell" data-align="end" className={styles.muted}>
        {file.id === null ? "–" : `#${file.id}`}
      </span>
      {needs && (
        <span role="cell" className={styles.muted} title={file.neededBy ?? undefined}>
          <span className={styles.text}>{file.neededBy ?? "–"}</span>
        </span>
      )}
      <span role="cell" data-align="end" title={fileSize(file.size, file.waves)}>
        {formatBytes(file.size)}
      </span>
      {removable && (
        <span role="cell" className={styles.remove}>
          {editable && actions.button}
        </span>
      )}
      {actions.menu}
    </div>
  );
}
