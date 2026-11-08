import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { moveMenuFocus, onClosePageMenus, withinWindow } from "./menuState";
import styles from "./AppMenu.module.css";

export type TabMenuItem = { separator: true } | { separator?: undefined; title: string; enabled?: boolean; run(): void };

interface TabMenuProps {
  /** Page coordinates: the pointer, or below the tab */
  x: number;
  y: number;
  label: string;
  items: TabMenuItem[];
  onClose(): void;
}

/** A tab's context menu, styled like AppMenu on every system. Uses the same modal <dialog> layer. */
export function TabMenu({ x, y, label, items, onClose }: TabMenuProps) {
  const layer = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ x, y });
  const enabled = () => [...list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? []];
  const latestClose = useRef(onClose);
  latestClose.current = onClose;

  // closePageMenus closes it synchronously, before the new dialog opens
  useEffect(() => onClosePageMenus(() => {
    layer.current?.close();
    latestClose.current();
  }), []);

  // Keep it inside the window and focus the first item
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    if (layer.current && !layer.current.open) layer.current.showModal();
    const { width, height } = element.getBoundingClientRect();
    setPlace(withinWindow(x, y, width, height));
    enabled()[0]?.focus();
  }, [x, y]);

  function pick(item: Exclude<TabMenuItem, { separator: true }>) {
    if (item.enabled === false) return;
    // Close first so the item runs with focus restored
    onClose();
    item.run();
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    if (!moveMenuFocus(enabled(), event.key)) {
      if (event.key !== "Tab") return;
      onClose();
    }
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <dialog
      ref={layer}
      className={styles.layer}
      aria-label={label}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      onContextMenu={(event) => { event.preventDefault(); if (event.target === event.currentTarget) onClose(); }}
    >
      <div ref={list} className={styles.menu} role="menu" aria-label={label} style={{ left: place.x, top: place.y }} onKeyDown={onKeyDown}>
        {items.map((item, index) => item.separator
          ? <div key={`separator-${index}`} className={styles.separator} role="separator" />
          : (
            <button key={item.title} type="button" role="menuitem" className={styles.item} tabIndex={-1}
              aria-disabled={item.enabled === false || undefined}
              onPointerEnter={(event) => { if (item.enabled !== false) event.currentTarget.focus(); }}
              onClick={() => pick(item)}>
              <span className={styles.title}>{item.title}</span>
            </button>
          ))}
      </div>
    </dialog>
  );
}

/** Copies text from a click handler. Falls back to execCommand where the clipboard API is unavailable or refused. */
export function copyText(text: string) {
  const old = () => {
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
  if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(text).catch(old);
  else old();
}
