import type { PointerEvent, ReactElement } from "react";
import styles from "./Menu.module.css";
import { layerDismiss, useMenu } from "./useMenu";

/** Actions and separators in a compact context menu. */
export type TabMenuItem =
  | { separator: true }
  | {
      separator?: undefined;
      title: string;
      enabled?: boolean;
      run(): void;
    };

interface TabMenuProps {
  /** Menu anchor in page CSS pixels, at the pointer or below the tab. */
  x: number;
  y: number;
  label: string;
  items: TabMenuItem[];
  onClose(): void;

  /** Open above y, as for a menu opened from the status bar. */
  above?: boolean;
}

/** A compact context menu in the modal layer, styled like the app menu. */
export function TabMenu({ x, y, label, items, onClose, above = false }: TabMenuProps): ReactElement {
  const { layer, list, place, pick, onKeyDown } = useMenu({ x, y }, onClose, above);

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
            <TabMenuAction key={item.title} item={item} onPick={pick} />
          ),
        )}
      </div>
    </dialog>
  );
}

type TabActionItem = Exclude<TabMenuItem, { separator: true }>;

function TabMenuAction({ item, onPick }: { item: TabActionItem; onPick(item: TabActionItem): void }): ReactElement {
  const onPointerEnter = (event: PointerEvent<HTMLButtonElement>): void => {
    if (item.enabled !== false) {
      event.currentTarget.focus();
    }
  };

  return (
    <button
      type="button"
      role="menuitem"
      className={styles.item}
      tabIndex={-1}
      aria-disabled={item.enabled === false || undefined}
      onPointerEnter={onPointerEnter}
      onClick={() => onPick(item)}
    >
      <span className={styles.title}>{item.title}</span>
    </button>
  );
}

/** Copy from a click handler, including where the clipboard API is refused. */
export function copyText(text: string): void {
  // Embedded browsers may lack clipboard access. Keep the selection-based
  // copy path for those hosts and for rejected clipboard writes.
  const old = (): void => {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.append(field);
    field.select();
    document.execCommand("copy");
    field.remove();
  };

  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).catch(old);
  } else {
    old();
  }
}
