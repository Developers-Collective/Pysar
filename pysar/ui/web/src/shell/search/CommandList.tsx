import type { ReactElement } from "react";
import { NO_COMMAND } from "../../core/commands/commandTable";
import searchStyles from "./ArchiveSearch.module.css";
import styles from "./CommandList.module.css";
import type { CommandRow } from "./searchTypes";
import { useSearchPopover } from "./useSearchField";

interface CommandListProps {
  listId: string;
  rows: readonly CommandRow[];
  highlighted: number;
  onHighlight(index: number): void;
  onPick(row: CommandRow): void;
}

/**
 * Show matching commands below the title bar's search field.
 *
 * Every command is one line. Disabled commands show their reason beside the
 * title and cannot be selected.
 */
export function CommandList({ listId, rows, highlighted, onHighlight, onPick }: CommandListProps): ReactElement {
  const popover = useSearchPopover(listId, highlighted);

  // data-no-drag keeps presses over the title bar from starting a window
  // drag. Preventing mousedown keeps focus in the field during a click.
  return (
    <div
      ref={popover}
      className={`${searchStyles.popover} ${styles.popover}`}
      data-no-drag=""
      onMouseDown={event => event.preventDefault()}
    >
      <div className={searchStyles.popoverTitle}>Commands</div>
      <div id={listId} className={searchStyles.options} role="listbox" aria-label="Commands">
        {rows.length === 0 && (
          <div className={searchStyles.note} role="option" aria-disabled="true" aria-selected={false}>
            {NO_COMMAND}
          </div>
        )}
        {rows.map((row, index) => (
          <CommandOption
            key={row.id}
            id={`${listId}-${index}`}
            row={row}
            active={index === highlighted}
            onHighlight={() => onHighlight(index)}
            onPick={() => onPick(row)}
          />
        ))}
      </div>
    </div>
  );
}

interface CommandOptionProps {
  id: string;
  row: CommandRow;
  active: boolean;
  onHighlight(): void;
  onPick(): void;
}

/** Show one command with its other places and its shortcut. */
function CommandOption({ id, row, active, onHighlight, onPick }: CommandOptionProps): ReactElement {
  const { state } = row.availability;
  const disabled = state === "disabled";
  const reason = state === "enabled" ? null : row.availability.reason;

  const onMouseMove = (): void => {
    if (!disabled && !active) {
      onHighlight();
    }
  };

  const onClick = (): void => {
    if (!disabled) {
      onPick();
    }
  };

  return (
    <div
      id={id}
      className={styles.row}
      role="option"
      aria-selected={active}
      aria-disabled={disabled || undefined}
      aria-description={reason ?? undefined}
      title={row.note ?? undefined}
      data-active={active || undefined}
      data-state={state}
      onMouseMove={onMouseMove}
      onClick={onClick}
    >
      <span className={styles.text}>
        <span className={styles.title}>{row.title}</span>
        {disabled && reason && <span className={styles.reason}>{reason}</span>}
      </span>
      <span className={styles.places}>{row.places}</span>
      {row.shortcut ? <kbd className={styles.shortcut}>{row.shortcut}</kbd> : <span />}
    </div>
  );
}
