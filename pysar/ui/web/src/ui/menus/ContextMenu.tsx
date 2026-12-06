import type { PointerEvent, ReactElement } from "react";
import { CheckIcon } from "../icons";
import styles from "./ContextMenu.module.css";
import { layerDismiss, useMenu } from "./useMenu";

/** Single-line actions and separators in a context menu. */
export type ContextMenuItem =
  | { separator: true }
  | {
      separator?: undefined;
      title: string;

      /** Shortcut shown in the right column, like "Ctrl R". */
      shortcut?: string;

      /**
       * A choice with a check mark when true, like in a pop-up button's menu.
       * Leave it out for an action.
       */
      checked?: boolean;

      enabled?: boolean;

      /** Tooltip of the item, like why it's off. */
      hint?: string;
      run(): void;
    };

interface ContextMenuProps {
  /** Menu anchor in page CSS pixels. */
  x: number;
  y: number;

  /** Control's top edge in px. Overflowing menus open above this edge. */
  above?: number;
  label: string;
  items: ContextMenuItem[];
  onClose(): void;
}

/** A modal menu of single-line actions with shortcuts. */
export function ContextMenu(props: ContextMenuProps): ReactElement {
  const { x, y, above, label, items, onClose } = props;
  const { layer, list, place, pick, onKeyDown } = useMenu({ x, y, above }, onClose);

  return (
    <dialog ref={layer} className={styles.layer} aria-label={label} {...layerDismiss(onClose)}>
      <div
        ref={list}
        className={styles.menu}
        role="menu"
        aria-label={label}
        style={{ left: place.x, top: place.y }}
        onKeyDown={onKeyDown}
      >
        {items.map((item, index) =>
          item.separator ? (
            <div key={`separator-${index}`} className={styles.separator} role="separator" />
          ) : (
            <ContextAction key={item.title} item={item} onPick={pick} />
          ),
        )}
      </div>
    </dialog>
  );
}

type ActionItem = Exclude<ContextMenuItem, { separator: true }>;

function ContextAction({ item, onPick }: { item: ActionItem; onPick(item: ActionItem): void }): ReactElement {
  const choice = item.checked !== undefined;

  const onPointerEnter = (event: PointerEvent<HTMLButtonElement>): void => {
    if (item.enabled !== false) {
      event.currentTarget.focus();
    }
  };

  return (
    <button
      type="button"
      role={choice ? "menuitemcheckbox" : "menuitem"}
      className={styles.item}
      tabIndex={-1}
      aria-checked={item.checked}
      aria-disabled={item.enabled === false || undefined}
      aria-keyshortcuts={item.shortcut?.replace(/ /g, "+")}
      title={item.hint}
      onPointerEnter={onPointerEnter}
      onClick={() => onPick(item)}
    >
      {choice && (
        <span className={styles.check} aria-hidden="true">
          {item.checked && <CheckIcon />}
        </span>
      )}
      <span className={styles.title}>{item.title}</span>
      {item.shortcut && <span className={styles.shortcut}>{item.shortcut}</span>}
    </button>
  );
}
