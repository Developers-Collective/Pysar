// Reusable table, detail header, fact list and sound-link widgets for the
// list-and-detail views.

import {
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { archiveCache } from "../../core/workspace/archiveCaches";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { CloseIcon, PencilIcon } from "../icons";
import { moveBetweenRows, useShowSound } from "../panel/PanelParts";
import panel from "../panel/panel.module.css";
import styles from "./ListDetail.module.css";
import type { ItemRow } from "./listDetailModel";
import { ENTER_NAME, rowLabel } from "./listWords";

/** Table column definition with grid track width and cell renderer. */
export interface Column<T> {
  key: string;
  title: string;

  /** CSS grid track size, such as "64px" or "minmax(120px, 1fr)". */
  width: string;
  hint?: string;
  end?: boolean;

  /** Dropped first when the list container narrows. */
  optional?: boolean;
  cell(row: T): ReactNode;
}

interface ItemListProps<T extends ItemRow> {
  label: string;
  columns: Column<T>[];
  rows: T[];
  selected: number | null;
  onSelect(index: number): void;
  empty?: ReactNode;
}

/** Keyboard-navigable listbox table with sticky column headers. */
export function ItemList<T extends ItemRow>({
  label,
  columns,
  rows,
  selected,
  onSelect,
  empty,
}: ItemListProps<T>): ReactElement {
  const list = useRef<HTMLDivElement>(null);

  // Keep the selected row in view when the selection moves.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const narrowColumns = columns.filter(column => !column.optional);
  const style = {
    "--columns": columns.map(column => column.width).join(" "),
    "--columns-narrow": narrowColumns.map(column => column.width).join(" "),
  } as CSSProperties;

  const onKeyDown = (event: KeyboardEvent): void => {
    moveBetweenRows(event, list.current, "[data-row]");
  };

  return (
    <div ref={list} className={styles.list} role="listbox" aria-label={label} style={style} onKeyDown={onKeyDown}>
      <div className={`${styles.row} ${styles.columns}`} aria-hidden="true">
        {columns.map(column => (
          <span
            key={column.key}
            title={column.hint}
            data-align={column.end ? "end" : undefined}
            data-optional={column.optional || undefined}
          >
            {column.title}
          </span>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className={styles.nothing}>{empty}</p>
      ) : (
        rows.map((row, at) => (
          <ListRow
            key={row.index}
            row={row}
            columns={columns}
            chosen={row.index === selected}
            focusable={row.index === selected || (selected === null && at === 0)}
            onSelect={onSelect}
          />
        ))
      )}
    </div>
  );
}

interface ListRowProps<T extends ItemRow> {
  row: T;
  columns: Column<T>[];
  chosen: boolean;

  /** Whether Tab stops on this row: the chosen row, or the first one. */
  focusable: boolean;
  onSelect(index: number): void;
}

/** Render one option row of an ItemList. Focusing the row selects it. */
function ListRow<T extends ItemRow>({ row, columns, chosen, focusable, onSelect }: ListRowProps<T>): ReactElement {
  const onFocus = (): void => {
    if (!chosen) {
      onSelect(row.index);
    }
  };

  return (
    <div
      className={`${styles.row} ${styles.item}`}
      role="option"
      aria-selected={chosen}
      data-row=""
      tabIndex={focusable ? 0 : -1}
      aria-label={rowLabel(row.label, row.index)}
      onFocus={onFocus}
      onClick={() => onSelect(row.index)}
    >
      {columns.map(column => (
        <span key={column.key} data-align={column.end ? "end" : undefined} data-optional={column.optional || undefined}>
          {column.cell(row)}
        </span>
      ))}
    </div>
  );
}

/** Render an item's name, italicized and muted when unnamed in the archive. */
export function ItemName({ name, label }: { name: string | null; label: string }): ReactElement {
  const unnamed = name ? "" : styles.unnamed;

  return (
    <span className={`${styles.cellText} ${unnamed}`} title={label}>
      {label}
    </span>
  );
}

interface DetailsPaneProps {
  label: string;
  busy?: boolean;
  children: ReactNode;
}

/** Scrollable right-hand container for the selected item's details. */
export function DetailsPane({ label, busy, children }: DetailsPaneProps): ReactElement {
  return (
    <aside className={styles.details} aria-label={label} aria-busy={busy || undefined}>
      <div className={styles.detailsBody}>{children}</div>
    </aside>
  );
}

interface DetailsTitleProps {
  name: string | null;
  label: string;
  index: number;

  /** Resolves to null on success or to a refusal message. */
  onRename?: (name: string) => Promise<string | null>;
  busy?: boolean;
  children?: ReactNode;
}

/** Details pane heading with the item's name, ID and an optional rename. */
export function DetailsTitle({ name, label, index, onRename, busy, children }: DetailsTitleProps): ReactElement {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const unnamed = name ? "" : styles.unnamed;

  // Close the rename form when another item shows.
  useEffect(() => {
    setDraft(null);
    setError("");
  }, [index, name]);

  const startRename = (): void => {
    setDraft(name ?? "");
    setError("");
  };

  const stopRename = (): void => {
    setDraft(null);
    setError("");
  };

  async function apply(): Promise<void> {
    if (draft === null || !onRename) {
      return;
    }

    const text = draft.trim();
    if (!text) {
      setError(ENTER_NAME);
      return;
    }

    if (text === name) {
      setDraft(null);
      return;
    }

    const refused = await onRename(text);
    if (refused) {
      setError(refused);
    } else {
      stopRename();
    }
  }

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    void apply();
  };

  const onChange = (event: ChangeEvent<HTMLInputElement>): void => {
    setDraft(event.target.value);
    setError("");
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      stopRename();
    }
  };

  return (
    <>
      <div className={styles.detailsHead}>
        {draft === null ? (
          <>
            <h2 className={`${styles.detailsName} ${unnamed}`}>{label}</h2>
            <span className={styles.detailsId}>ID {index}</span>
            <span className={styles.headActions}>
              {children}
              {onRename && (
                <button
                  type="button"
                  className={styles.editButton}
                  disabled={busy}
                  aria-label="Rename"
                  title="Rename"
                  onClick={startRename}
                >
                  <PencilIcon />
                </button>
              )}
            </span>
          </>
        ) : (
          <form className={styles.rename} onSubmit={onSubmit}>
            <input
              className={styles.input}
              aria-label="Name"
              value={draft}
              autoFocus
              spellCheck={false}
              aria-invalid={Boolean(error) || undefined}
              disabled={busy}
              onChange={onChange}
              onKeyDown={onKeyDown}
            />
            <button type="submit" className={panel.button} data-small="" data-primary="" disabled={busy}>
              Rename
            </button>
            <button type="button" className={panel.button} data-small="" disabled={busy} onClick={stopRename}>
              Cancel
            </button>
          </form>
        )}
      </div>
      {error && (
        <p className={styles.status} data-error="" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** Key-value definition list for a detail pane. */
export function Facts({ label, children }: { label?: string; children: ReactNode }): ReactElement {
  return (
    <dl className={styles.facts} aria-label={label}>
      {children}
    </dl>
  );
}

interface FactProps {
  label: string;
  hint?: string;
  children: ReactNode;
}

/** Single labelled row inside Facts. */
export function Fact({ label, hint, children }: FactProps): ReactElement {
  return (
    <div title={hint}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Sound identifier linked from an item's detail pane. */
export interface SoundRef {
  soundId: number;
  name: string;
  type: string;
}

/** Button link that reveals a sound in the archive's sound list. */
export function SoundLink({ archive, sound }: { archive: ArchiveTab; sound: SoundRef }): ReactElement {
  const showSound = useShowSound(archive.id);
  if (!showSound) {
    return <>{sound.name}</>;
  }

  return (
    <button type="button" className={styles.link} onClick={() => showSound(sound.soundId)}>
      {sound.name}
    </button>
  );
}

interface RemoveButtonProps {
  label: string;
  onClick(): void;
  disabled?: boolean;
}

/** Icon button for removing an entry from a table row. */
export function RemoveButton({ label, onClick, disabled }: RemoveButtonProps): ReactElement {
  return (
    <button
      type="button"
      className={panel.iconButton}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <CloseIcon />
    </button>
  );
}

// The picked row's index by archive ID, then by view.
const picked = archiveCache<Map<string, number>>();

/** Remember the selected index per archive and view across tab switches. */
export function usePicked(view: string, archiveId: string): [number | null, (index: number) => void] {
  const remembered = (): number | null => picked.get(archiveId)?.get(view) ?? null;
  const [index, setIndex] = useState<number | null>(remembered);

  // Another view or archive shows its own remembered row.
  useEffect(() => {
    setIndex(remembered());
  }, [view, archiveId]);

  const pick = (next: number): void => {
    let map = picked.get(archiveId);
    if (!map) {
      map = new Map();
      picked.set(archiveId, map);
    }

    map.set(view, next);
    setIndex(next);
  };

  return [index, pick];
}
