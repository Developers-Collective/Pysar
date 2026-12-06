import { type KeyboardEvent, type MouseEvent, type ReactElement, useState } from "react";
import { MoreIcon } from "../../ui/icons";
import { ContextMenu, type ContextMenuItem } from "../../ui/menus/ContextMenu";
import styles from "./GroupTables.module.css";
import { fileActions } from "./groupsWords";

/**
 * What a row's menu and keys do. Each action applies to the row, or to the
 * whole selection when the row is part of it.
 */
interface EntryActions {
  name: string;
  busy: boolean;

  /** Select the row unless it is selected, before its menu opens. */
  onClaim(): void;
  onRemove(): void;
  onMove(): void;

  /** Move one place up or down. Leave both out where the order is fixed. */
  shift?: { up: boolean; down: boolean; run(by: -1 | 1): void };
}

interface EntryMenu {
  button: ReactElement;
  menu: ReactElement | null;
  onContextMenu(event: MouseEvent): void;
  onKeyDown(event: KeyboardEvent<HTMLElement>): void;
}

/** Give a group entry a keyboard-accessible action button and context menu. */
export function useGroupEntryMenu(actions: EntryActions): EntryMenu {
  const { name, busy, onClaim, onRemove, onMove, shift } = actions;
  const [place, setPlace] = useState<{ x: number; y: number } | null>(null);
  const label = fileActions(name);
  const items: ContextMenuItem[] = [
    { title: "Move to group…", enabled: !busy, run: onMove },
    ...(shift
      ? [
          { title: "Move up", enabled: !busy && shift.up, run: () => shift.run(-1) },
          { title: "Move down", enabled: !busy && shift.down, run: () => shift.run(1) },
        ]
      : []),
    { separator: true },
    { title: "Remove from group", enabled: !busy, run: onRemove },
  ];

  function openAt(element: HTMLElement): void {
    const box = element.getBoundingClientRect();
    onClaim();
    setPlace({ x: box.left, y: box.bottom });
  }

  return {
    button: (
      <button
        type="button"
        className={styles.actions}
        disabled={busy}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={place !== null}
        onClick={event => openAt(event.currentTarget)}
      >
        <MoreIcon />
      </button>
    ),
    menu: place && <ContextMenu {...place} label={label} items={items} onClose={() => setPlace(null)} />,
    onContextMenu: event => {
      event.preventDefault();
      event.currentTarget.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
      onClaim();
      setPlace({ x: event.clientX, y: event.clientY });
    },
    onKeyDown: event => {
      if (busy) {
        return;
      }

      if (event.key === "Delete" && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        onRemove();
      } else if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        event.stopPropagation();
        const by = event.key === "ArrowUp" ? -1 : 1;
        if (by < 0 ? shift?.up : shift?.down) {
          shift?.run(by);
        }
      } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        openAt(event.currentTarget);
      }
    },
  };
}
