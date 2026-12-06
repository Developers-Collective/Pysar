import { type MouseEvent as ReactMouseEvent, useEffect, useId, useRef, useState } from "react";
import type { ArchiveSummary, SoundStateSummary } from "../../../shared/archives";
import { isMac } from "../../core/common";
import { ChevronDownIcon, FunnelIcon, SmallCloseIcon } from "../../ui/icons";
import { FilterMenu } from "./FilterMenu";
import { filterLabel, filtersLabel, showAllTitle } from "./listWords";
import styles from "./SoundTypeFilters.module.css";
import {
  ALL_SOUNDS,
  activeFilters,
  type FilterKey,
  filterShortcut,
  isAvailable,
  shortcutLabel,
  toggle,
} from "./soundFilters";

/**
 * The list's filter as kind and state bits (types) and the callback that
 * changes it. summary and states give the counts that the menu shows.
 */
export interface FiltersProps {
  types: number;
  summary: ArchiveSummary;
  states?: SoundStateSummary;
  onChange(types: number): void;
}

/**
 * The filter button at the end of the list heading, with a cross to clear and
 * a menu of kind and state filters with counts.
 *
 * Digits pick filters in the menu, and with Option (Alt) anywhere in the list.
 * 0 clears and Cmd+Shift+F (Ctrl+Shift+F) opens the menu. These are the same
 * filters as the search field's type: and is: chips.
 */
export function SoundTypeFilters({ types, summary, states, onChange }: FiltersProps) {
  const mac = isMac();

  // When the menu opens from the keyboard, its first item takes focus.
  // Otherwise the menu itself takes focus, so the digits work.
  const [menu, setMenu] = useState<{ keyboard: boolean } | null>(null);
  const control = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDialogElement>(null);
  const menuId = useId();
  const active = activeFilters(types);

  function close(refocus: boolean): void {
    // Close the modal first so the button can take focus back.
    layer.current?.close();
    setMenu(null);
    if (refocus) {
      trigger.current?.focus();
    }
  }

  // Keyboard-triggered clicks have detail 0.
  function toggleMenu(event: ReactMouseEvent<HTMLButtonElement>): void {
    if (menu) {
      close(true);
    } else {
      setMenu({ keyboard: event.detail === 0 });
    }
  }

  function apply(found: FilterKey): void {
    if (found.action === "menu") {
      if (menu) {
        close(true);
      } else {
        setMenu({ keyboard: true });
      }
    } else if (found.action === "clear") {
      if (types !== ALL_SOUNDS) {
        onChange(ALL_SOUNDS);
      }
    } else if (isAvailable(found.entry, types, summary, states)) {
      onChange(toggle(types, found.entry));
    }
  }

  // The key listener below is added once. It calls through this ref to reach
  // the filter and the menu of the latest render.
  const latestApply = useRef(apply);
  latestApply.current = apply;

  // The filter keys work anywhere in the window. Not in text fields, where
  // Option types characters like [ and ] on a German Mac. Not while something
  // else covers the list, like the paste sheet or a menu.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }

      const found = filterShortcut(event, mac);
      if (!found) {
        return;
      }

      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) {
        return;
      }

      if ([...document.querySelectorAll("dialog[open]")].some(dialog => dialog !== layer.current)) {
        return;
      }

      event.preventDefault();
      if (!event.repeat) {
        latestApply.current(found);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mac]);

  const label = active.length ? filtersLabel(active.map(entry => entry.label)) : "Filter sounds";

  return (
    <div ref={control} className={styles.control} data-active={active.length > 0 || undefined}>
      <button
        ref={trigger}
        type="button"
        className={styles.trigger}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        title="Filter sounds"
        aria-controls={menu ? menuId : undefined}
        aria-keyshortcuts={mac ? "Meta+Shift+F" : "Control+Shift+F"}
        aria-label={label}
        onClick={toggleMenu}
      >
        <FunnelIcon className={styles.funnel} />
        <span className={styles.label}>{filterLabel(types)}</span>
        {active.length > 0 && (
          <span className={styles.badge} aria-hidden="true">
            {active.length}
          </span>
        )}
        <ChevronDownIcon className={styles.chevron} />
      </button>
      {active.length > 0 && (
        <button
          type="button"
          className={styles.clear}
          aria-label="Show all sounds"
          title={showAllTitle(shortcutLabel(0, mac))}
          onClick={() => onChange(ALL_SOUNDS)}
        >
          <SmallCloseIcon />
        </button>
      )}
      {menu && (
        <FilterMenu
          id={menuId}
          layer={layer}
          anchor={control}
          keyboard={menu.keyboard}
          types={types}
          summary={summary}
          states={states}
          mac={mac}
          onChange={onChange}
          onKey={apply}
          onClose={close}
        />
      )}
    </div>
  );
}
