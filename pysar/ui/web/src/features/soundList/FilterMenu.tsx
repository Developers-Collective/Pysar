import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ArchiveSummary, SoundStateSummary } from "../../../shared/archives";
import { moveMenuFocus, onClosePageMenus } from "../../core/menuState";
import { changeSetting, useSettings } from "../../core/settings/settings";
import { KindIcon, SmallCheckIcon } from "../../ui/icons";
import { STILL_COUNTING } from "../../ui/shellWords";
import {
  allAgain,
  describeFilters,
  filterCount,
  filterTitle,
  NONE_LIKE_THAT,
  noKind,
  onlyKind,
  toggleKind,
  tracksColumnTitle,
} from "./listWords";
import type { FiltersProps } from "./SoundTypeFilters";
import styles from "./SoundTypeFilters.module.css";
import {
  ALL_SOUNDS,
  activeFilters,
  countOf,
  type FilterEntry,
  type FilterKey,
  isAvailable,
  isOn,
  KIND_FILTERS,
  menuShortcut,
  STATE_FILTERS,
  shortcutLabel,
  toggle,
} from "./soundFilters";
import { SoundStateIcon, stateFilterOf, stateHint } from "./soundStates";

// Distances in px. MARGIN keeps the menu off the window's edges. GAP
// separates the menu from its button.
const MARGIN = 8;
const GAP = 6;

// The menu stays hidden until it's placed, so it never shows at the wrong spot.
const HIDDEN: CSSProperties = { visibility: "hidden" };

interface FilterPlace {
  left: number;
  top: number;
  height: number;
}

/**
 * Place the menu at the end of its button: below the button, or above it when
 * there's more room there. The menu stays MARGIN px inside the window.
 */
function placeMenu(box: DOMRect, width: number, wanted: number): FilterPlace {
  const below = innerHeight - MARGIN - box.bottom - GAP;
  const above = box.top - GAP - MARGIN;
  const down = below >= wanted || below >= above;
  const height = Math.max(120, down ? below : above);
  const left = Math.max(MARGIN, Math.min(box.right - width, innerWidth - MARGIN - width));
  if (down) {
    return { left, top: box.bottom + GAP, height };
  }

  return { left, top: Math.max(MARGIN, box.top - GAP - Math.min(wanted, height)), height };
}

/** Say what picking a filter does, for the filter's tooltip. */
function entryHint(entry: FilterEntry, types: number, available: boolean, partial: boolean): string {
  if (entry.group === "state") {
    const filter = available ? stateFilterOf(types, entry.id) : null;
    const lines = [stateHint(entry.id, "", filter)];
    if (!available) {
      lines.push(NONE_LIKE_THAT);
    }

    if (partial) {
      lines.push(STILL_COUNTING);
    }

    return lines.join("\n");
  }

  const label = entry.label.toLowerCase();
  const kinds = types & ALL_SOUNDS;
  if (!available) {
    return noKind(label);
  }

  if (kinds === ALL_SOUNDS) {
    return onlyKind(label);
  }

  if (kinds === entry.bit) {
    return allAgain((types & ~ALL_SOUNDS) !== 0);
  }

  return toggleKind(label, isOn(types, entry));
}

interface FilterItemProps extends FiltersProps {
  entry: FilterEntry;
  mac: boolean;
}

function FilterItem({ entry, types, summary, states, mac, onChange }: FilterItemProps) {
  const on = isOn(types, entry);
  const available = isAvailable(entry, types, summary, states);
  const { count, partial } = countOf(entry, summary, states);
  const hint = entryHint(entry, types, available, partial);

  return (
    <button
      type="button"
      role="menuitemcheckbox"
      className={styles.item}
      tabIndex={-1}
      data-entry={entry.id}
      data-kind={entry.group === "kind" ? entry.id : undefined}
      aria-checked={on}
      aria-disabled={!available || undefined}
      aria-keyshortcuts={`${entry.digit} Alt+${entry.digit}`}
      title={filterTitle(hint, entry.digit, shortcutLabel(entry.digit, mac))}
      onPointerEnter={event => {
        if (available) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
      onClick={() => {
        if (available) {
          onChange(toggle(types, entry));
        }
      }}
    >
      <SmallCheckIcon className={styles.check} />
      <span className={styles.icon}>
        {entry.group === "kind" ? <KindIcon kind={entry.id} /> : <SoundStateIcon state={entry.id} />}
      </span>
      <span className={styles.name}>{entry.label}</span>
      {count === null ? (
        <span className={styles.count} data-pending="" aria-label="Counting" />
      ) : (
        <span className={styles.count} data-partial={partial || undefined}>
          {filterCount(count, partial)}
        </span>
      )}
      <kbd className={styles.digit} aria-hidden="true">
        {entry.digit}
      </kbd>
    </button>
  );
}

/** The States heading, with a progress bar while the host counts the states. */
function StatesHeading({ summary, states }: { summary: ArchiveSummary; states?: SoundStateSummary }) {
  if (!states?.counting) {
    return (
      <div className={styles.section}>
        <span aria-hidden="true">States</span>
      </div>
    );
  }

  let share = 0;
  if (states.known !== undefined && summary.sound_count > 0) {
    share = Math.min(1, Math.max(0, states.known / summary.sound_count));
  }

  return (
    <div className={styles.section}>
      <span aria-hidden="true">States</span>
      <span
        className={styles.progress}
        role="progressbar"
        aria-label="Loading sound states"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(share * 100)}
        style={{ "--known": share } as CSSProperties}
      >
        <span aria-hidden="true">Counting…</span>
        <i />
      </span>
    </div>
  );
}

interface FilterMenuProps extends FiltersProps {
  id: string;

  /** The menu's <dialog>. The owner holds the ref to close the dialog. */
  layer: RefObject<HTMLDialogElement | null>;

  /** The filter control that the menu lines up with. */
  anchor: RefObject<HTMLDivElement | null>;

  /** True when the menu was opened from the keyboard. */
  keyboard: boolean;
  mac: boolean;

  /** Called with each filter shortcut pressed while the menu has focus. */
  onKey(found: FilterKey): void;

  /**
   * Called when the menu should close. refocus is true when focus should go
   * back to the filter button.
   */
  onClose(refocus: boolean): void;
}

/**
 * The filter menu. It opens below its button, or above the button when
 * there's more room there.
 *
 * The menu is a modal <dialog> that covers the whole window, like the tab
 * menu. A press outside the menu closes it. The dialog also keeps gui_lib from
 * dragging the window by a spot under the menu. The menu stays open while
 * filters are picked.
 */
export function FilterMenu({
  id,
  layer,
  anchor,
  keyboard,
  types,
  summary,
  states,
  mac,
  onChange,
  onKey,
  onClose,
}: FilterMenuProps) {
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<FilterPlace | null>(null);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const active = activeFilters(types);
  const { tracksColumn } = useSettings();
  const counting = states?.counting === true;

  const enabled = () => {
    const items = list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])');
    return Array.from(items ?? []);
  };

  // Close the menu at once when something opens over it, like the paste
  // sheet.
  useEffect(() => {
    return onClosePageMenus(() => latestClose.current(false));
  }, []);

  // Line the menu up with the button's end and keep it inside the window.
  // When the menu was opened from the keyboard, the first picked filter takes
  // focus. With none picked the first filter does. When it was opened with the
  // pointer, the menu itself takes focus so the digits work.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) {
      return;
    }

    if (layer.current && !layer.current.open) {
      layer.current.showModal();
    }

    function measure(): void {
      const box = anchor.current?.getBoundingClientRect();
      if (box && element) {
        setPlace(placeMenu(box, element.offsetWidth, element.scrollHeight));
      }
    }

    measure();
    if (keyboard) {
      const items = enabled();
      const picked = items.find(item => item.getAttribute("aria-checked") === "true");
      const first = items.find(item => item.dataset.entry);
      (picked ?? first)?.focus();
    } else {
      element.focus();
    }

    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  function onKeyDown(event: ReactKeyboardEvent): void {
    const items = enabled();
    const found = menuShortcut(event);
    if (found) {
      onKey(found);

      // Move focus to the toggled filter.
      if (found.action === "toggle") {
        items.find(item => item.dataset.entry === found.entry.id)?.focus();
      }
    } else if (event.key === "Tab") {
      onClose(true);
    } else if (!moveMenuFocus(items, event.key)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  }

  const shown: CSSProperties = place ? { left: place.left, top: place.top, maxHeight: place.height } : HIDDEN;
  const filters = { types, summary, states, mac, onChange };

  return (
    <dialog
      ref={layer}
      className={styles.layer}
      aria-label="Filter sounds"
      data-no-drag=""
      onCancel={event => {
        event.preventDefault();
        onClose(true);
      }}
      // The browser can still close the dialog (Escape twice). Sync our state.
      onClose={() => latestClose.current(false)}
      onClick={event => {
        if (event.target === event.currentTarget) {
          onClose(true);
        }
      }}
    >
      <div
        ref={list}
        id={id}
        className={styles.menu}
        role="menu"
        aria-label="Filter sounds"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        style={shown}
      >
        <div className={styles.head}>
          <span className={styles.title}>Filter</span>
          <button
            type="button"
            role="menuitem"
            className={styles.reset}
            tabIndex={-1}
            aria-disabled={!active.length || undefined}
            aria-keyshortcuts="0 Alt+0"
            onPointerEnter={event => {
              if (active.length) {
                event.currentTarget.focus({ preventScroll: true });
              }
            }}
            onClick={() => {
              if (active.length) {
                onChange(ALL_SOUNDS);
              }
            }}
          >
            Show all<kbd aria-hidden="true">0</kbd>
          </button>
        </div>
        <div className={styles.group} role="group" aria-label="Kinds">
          {/* No kind picked means all kinds. */}
          <div className={styles.section} aria-hidden="true">
            <span>Kinds</span>
          </div>
          {KIND_FILTERS.map(entry => (
            <FilterItem key={entry.id} entry={entry} {...filters} />
          ))}
        </div>
        <div className={styles.group} role="group" aria-label="States" aria-busy={counting || undefined}>
          <StatesHeading summary={summary} states={states} />
          {STATE_FILTERS.map(entry => (
            <FilterItem key={entry.id} entry={entry} {...filters} />
          ))}
        </div>
        <div className={styles.group} role="group" aria-label="Columns">
          <div className={styles.section} aria-hidden="true">
            <span>Columns</span>
          </div>
          <button
            type="button"
            role="menuitemcheckbox"
            className={styles.item}
            tabIndex={-1}
            aria-checked={tracksColumn}
            title={tracksColumnTitle(tracksColumn)}
            onPointerEnter={event => event.currentTarget.focus({ preventScroll: true })}
            onClick={() => changeSetting("tracksColumn", !tracksColumn)}
          >
            <SmallCheckIcon className={styles.check} />
            <span className={styles.icon} />
            <span className={styles.name}>Tracks</span>
          </button>
        </div>
        <p className={styles.announced} aria-live="polite">
          {describeFilters(types)}
        </p>
      </div>
    </dialog>
  );
}
