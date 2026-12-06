import type { ReactElement } from "react";
import type { GroupLoadRow } from "../../../shared/groups";
import { loadKind } from "../../ui/itemViews/listDetailModel";
import { useShowSound } from "../../ui/panel/PanelParts";
import type { TableStyle } from "./GroupFilesTable";
import styles from "./GroupTables.module.css";
import { NO_LOADS } from "./groupsWords";
import { type EntrySelect, type EntryTable, useEntryTable } from "./useEntryTable";
import { useGroupEntryMenu } from "./useGroupEntryMenu";

/**
 * The picked group's load entries, the selected ones and what the table asks
 * for. Every action names its load entries by their indexes among the
 * group's entries.
 */
export interface GroupLoadsTableProps extends EntrySelect {
  archiveId: string;
  platform: string;
  loads: readonly GroupLoadRow[];
  busy: boolean;
  removable: boolean;
  onRemove(entries: readonly number[]): void;

  /** Ask which group the load entries move to. */
  onMove(entries: readonly number[]): void;
}

/**
 * What a group loads and which parts of each: the load flags of its file on
 * the 3DS and Wii U, or its entries on the DS. An item that is a sound links
 * to the sound in the sound list.
 *
 * Load entries can be selected, several at once. A row's menu and its keys
 * apply to the whole selection when the row is part of it.
 */
export function GroupLoadsTable(props: GroupLoadsTableProps): ReactElement {
  const { archiveId, platform, loads, busy, removable, selection, onSelect } = props;
  const showSound = useShowSound(archiveId);
  const selectable = removable ? loads.map(load => load.entry) : [];
  const table = useEntryTable({ selection, onSelect }, selectable, busy);

  if (!loads.length) {
    return <p className={styles.empty}>{NO_LOADS}</p>;
  }

  const tracks = ["132px", "minmax(170px, 1.5fr)", "minmax(150px, 1.2fr)", removable && "30px"];
  const style: TableStyle = { "--columns": tracks.filter(Boolean).join(" ") };

  return (
    <div
      ref={table.ref}
      className={styles.table}
      role="table"
      aria-label="Load entries"
      aria-multiselectable={removable || undefined}
      style={style}
      onKeyDown={table.onKeyDown}
    >
      <div className={styles.head} role="row">
        <span role="columnheader">Kind</span>
        <span role="columnheader">Item</span>
        <span role="columnheader">Loads</span>
        {removable && <span role="columnheader" aria-label="Actions" />}
      </div>
      {loads.map(load => (
        <LoadRow
          key={load.entry}
          load={load}
          platform={platform}
          busy={busy}
          removable={removable}
          showSound={showSound}
          selected={selection.rows.includes(load.entry)}
          table={table}
          onRemove={props.onRemove}
          onMove={props.onMove}
        />
      ))}
    </div>
  );
}

interface LoadRowProps extends LoadItemProps {
  platform: string;
  busy: boolean;
  removable: boolean;
  selected: boolean;
  table: EntryTable;
  onRemove(entries: readonly number[]): void;
  onMove(entries: readonly number[]): void;
}

function LoadRow(props: LoadRowProps): ReactElement {
  const { load, platform, busy, removable, showSound, selected, table } = props;
  const claim = (): readonly number[] => table.claim(load.entry);
  const actions = useGroupEntryMenu({
    name: load.name,
    busy,
    onClaim: claim,
    onRemove: () => props.onRemove(claim()),
    onMove: () => props.onMove(claim()),
  });

  return (
    <div
      className={styles.row}
      role="row"
      data-entry-row=""
      data-entry={removable ? load.entry : undefined}
      aria-selected={removable ? selected : undefined}
      tabIndex={0}
      onClick={removable ? event => table.press(event, load.entry) : undefined}
      onContextMenu={removable ? actions.onContextMenu : undefined}
      onKeyDown={removable ? actions.onKeyDown : undefined}
    >
      <span role="cell" className={styles.muted}>
        {loadKind(load.kind, platform)}
      </span>
      <span role="cell" title={load.name}>
        <LoadItem load={load} showSound={showSound} />
      </span>
      <span role="cell" className={styles.muted} title={load.parts}>
        <span className={styles.text}>{load.parts}</span>
      </span>
      {removable && (
        <span role="cell" className={styles.remove}>
          {actions.button}
        </span>
      )}
      {actions.menu}
    </div>
  );
}

interface LoadItemProps {
  load: GroupLoadRow;

  /** Reveal a sound in the sound list, or null where there is none. */
  showSound: ((soundId: number) => void) | null;
}

// A sound reads like "#12 SE_JUMP" and links to the sound list. Other items
// read by name.
function LoadItem({ load, showSound }: LoadItemProps) {
  const { soundId } = load;
  if (soundId === null) {
    return <span className={styles.text}>{load.name}</span>;
  }

  const label = (
    <>
      <span className={styles.id}>#{soundId}</span> {load.name}
    </>
  );

  if (!showSound) {
    return <span className={styles.text}>{label}</span>;
  }

  return (
    <button type="button" className={styles.link} onClick={() => showSound(soundId)}>
      {label}
    </button>
  );
}
