import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
  type RefObject } from "react";
import type { ArchiveSummary, SoundStateName, SoundStateSummary } from "../../shared/archives";
import { isMac } from "../common";
import { ChevronDownIcon, FunnelIcon, KindIcon, SmallCheckIcon, SmallCloseIcon } from "../icons";
import { changeSetting, useSettings } from "../settings/settings";
import { onClosePageMenus } from "../shell/menuState";
import { SoundStateIcon, stateFilterOf, stateHint } from "./soundStates";
import {
  ALL_SOUNDS, activeFilters, countOf, describeFilters, filterLabel, filterShortcut, isAvailable, isOn, KIND_FILTERS, menuShortcut,
  shortcutLabel, STATE_FILTERS, toggle, type FilterEntry, type FilterKey,
} from "./soundFilters";
import styles from "./SoundTypeFilters.module.css";

// Tooltip for state counts while the host is still counting.
const COUNTING = "Pysar is still finding out about the archive's other sounds";
// MARGIN keeps the menu off the window's edges. GAP separates it from the button.
const MARGIN = 8;
const GAP = 6;

interface FiltersProps { types: number; summary: ArchiveSummary; states?: SoundStateSummary; onChange(types: number): void }

/** The filter button at the end of the list heading, with ✕ to clear and a menu of kind and
    state filters with counts (rules in soundFilters.ts).

    Digits pick filters in the menu, and with ⌥ (Alt) anywhere in the list. 0 clears and ⌘⇧F
    (Ctrl+Shift+F) opens the menu. These are the same filters as the search field's type: and
    is: chips (soundSearch.ts). */
export function SoundTypeFilters({ types, summary, states, onChange }: FiltersProps) {
  const mac = isMac();
  // Opened from the keyboard, the first item takes focus. Otherwise the menu itself does, so
  // the digits work.
  const [menu, setMenu] = useState<{ keyboard: boolean } | null>(null);
  const control = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDialogElement>(null);
  const menuId = useId();
  const active = activeFilters(types);

  function close(refocus: boolean) {
    // Close the modal first so the button can take focus back.
    layer.current?.close();
    setMenu(null);
    if (refocus) trigger.current?.focus();
  }

  function apply(found: FilterKey) {
    if (found.action === "menu") {
      if (menu) close(true);
      else setMenu({ keyboard: true });
    } else if (found.action === "clear") {
      if (types !== ALL_SOUNDS) onChange(ALL_SOUNDS);
    } else if (isAvailable(found.entry, types, summary, states)) {
      onChange(toggle(types, found.entry));
    }
  }
  const latestApply = useRef(apply);
  latestApply.current = apply;

  // Filter keys anywhere in the list. Not in text fields, where ⌥ types characters like [ and ]
  // on a German Mac. Not while something covers the list, like the paste sheet or a menu.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const found = filterShortcut(event, mac);
      if (!found) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
      if ([...document.querySelectorAll("dialog[open]")].some(dialog => dialog !== layer.current)) return;
      event.preventDefault();
      if (!event.repeat) latestApply.current(found);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mac]);

  return <div ref={control} className={styles.control} data-active={active.length > 0 || undefined}>
    <button ref={trigger} type="button" className={styles.trigger} aria-haspopup="menu" aria-expanded={menu !== null} title="Filter sounds"
      aria-controls={menu ? menuId : undefined} aria-keyshortcuts={mac ? "Meta+Shift+F" : "Control+Shift+F"}
      aria-label={active.length ? `Filters: ${active.map(entry => entry.label).join(", ")}` : "Filter sounds"}
      // Keyboard-triggered clicks have detail 0.
      onClick={event => menu ? close(true) : setMenu({ keyboard: event.detail === 0 })}>
      <FunnelIcon className={styles.funnel} />
      <span className={styles.label}>{filterLabel(types)}</span>
      {active.length > 0 && <span className={styles.badge} aria-hidden="true">{active.length}</span>}
      <ChevronDownIcon className={styles.chevron} />
    </button>
    {active.length > 0 && <button type="button" className={styles.clear} aria-label="Show all sounds" title={`Show all sounds (${shortcutLabel(0, mac)})`}
      onClick={() => onChange(ALL_SOUNDS)}>
      <SmallCloseIcon />
    </button>}
    {menu && <FilterMenu id={menuId} layer={layer} anchor={control} keyboard={menu.keyboard} types={types} summary={summary} states={states}
      mac={mac} onChange={onChange} onKey={apply} onClose={close} />}
  </div>;
}

interface MenuProps extends FiltersProps {
  id: string;
  layer: RefObject<HTMLDialogElement | null>;
  anchor: RefObject<HTMLDivElement | null>;
  keyboard: boolean;
  mac: boolean;
  onKey(found: FilterKey): void;
  onClose(refocus: boolean): void;
}

/** The filter menu below its button, or above where there's more room.

    A full-window modal <dialog> like shell/TabMenu.tsx. An outside press closes it, and
    gui_lib can't drag the window from under it. It stays open while filters are picked. */
function FilterMenu({ id, layer, anchor, keyboard, types, summary, states, mac, onChange, onKey, onClose }: MenuProps) {
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; height: number } | null>(null);
  const enabled = () => [...list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? []];
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const active = activeFilters(types);
  const { tracksColumn } = useSettings();
  const counting = states?.counting === true;
  const share = counting && states?.known !== undefined && summary.sound_count > 0 ? Math.min(1, Math.max(0, states.known / summary.sound_count)) : 0;

  // Close at once when something opens over it, like the paste sheet (closePageMenus).
  useEffect(() => onClosePageMenus(() => latestClose.current(false)), []);

  // Place it at the button's end within the window. From the keyboard focus the first picked
  // filter (or the first filter). From the pointer focus the menu so the digits work.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    if (layer.current && !layer.current.open) layer.current.showModal();
    function measure() {
      const box = anchor.current?.getBoundingClientRect();
      if (!box || !element) return;
      const width = element.offsetWidth;
      const wanted = element.scrollHeight;
      const below = innerHeight - MARGIN - box.bottom - GAP;
      const above = box.top - GAP - MARGIN;
      const down = below >= wanted || below >= above;
      const height = Math.max(120, down ? below : above);
      const top = down ? box.bottom + GAP : Math.max(MARGIN, box.top - GAP - Math.min(wanted, height));
      setPlace({ left: Math.max(MARGIN, Math.min(box.right - width, innerWidth - MARGIN - width)), top, height });
    }
    measure();
    if (keyboard) (enabled().find(item => item.getAttribute("aria-checked") === "true") ?? enabled().find(item => item.dataset.entry))?.focus();
    else element.focus();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  function onKeyDown(event: ReactKeyboardEvent) {
    const items = enabled();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[event.key];
    const found = menuShortcut(event);
    if (found) {
      onKey(found);
      // Move focus to the toggled filter.
      if (found.action === "toggle") items.find(item => item.dataset.entry === found.entry.id)?.focus();
    } else if (step) {
      items[index < 0 ? (step > 0 ? 0 : items.length - 1) : (index + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home") items[0]?.focus();
    else if (event.key === "End") items[items.length - 1]?.focus();
    else if (event.key === "Tab") onClose(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  const row = (entry: FilterEntry) => {
    const on = isOn(types, entry);
    const available = isAvailable(entry, types, summary, states);
    const { count, partial } = countOf(entry, summary, states);
    const key = shortcutLabel(entry.digit, mac);
    let hint: string;
    if (entry.group === "state") {
      const state = entry.id as SoundStateName;
      hint = available ? stateHint(state, "", stateFilterOf(types, state)) : `${stateHint(state)}\nNone of the archive's sounds is like that`;
      if (partial) hint += `\n${COUNTING}`;
    } else {
      const kinds = types & ALL_SOUNDS;
      const stateBits = types & ~ALL_SOUNDS;
      const label = entry.label.toLowerCase();
      hint = !available ? `The archive has no ${label}`
        : kinds === ALL_SOUNDS ? `Show only ${label}. Pick more to combine them.`
          : kinds === entry.bit ? `Show ${stateBits ? "every kind" : "all sounds"} again` : `${on ? "Hide" : "Include"} ${label}`;
    }
    return <button key={entry.id} type="button" role="menuitemcheckbox" className={styles.item} tabIndex={-1} data-entry={entry.id}
      data-kind={entry.group === "kind" ? entry.id : undefined} aria-checked={on} aria-disabled={!available || undefined}
      aria-keyshortcuts={`${entry.digit} Alt+${entry.digit}`} title={`${hint}\n(${entry.digit}, or ${key} from the list)`}
      onPointerEnter={event => { if (available) event.currentTarget.focus({ preventScroll: true }); }}
      onClick={() => { if (available) onChange(toggle(types, entry)); }}>
      <SmallCheckIcon className={styles.check} />
      <span className={styles.icon}>{entry.group === "kind" ? <KindIcon kind={entry.id} /> : <SoundStateIcon state={entry.id as SoundStateName} />}</span>
      <span className={styles.name}>{entry.label}</span>
      {count === null
        ? <span className={styles.count} data-pending="" aria-label="Counting" />
        : <span className={styles.count} data-partial={partial || undefined}>{count.toLocaleString("en-US")}{partial ? "+" : ""}</span>}
      <kbd className={styles.digit} aria-hidden="true">{entry.digit}</kbd>
    </button>;
  };

  return <dialog ref={layer} className={styles.layer} aria-label="Filter sounds" data-no-drag=""
    onCancel={event => { event.preventDefault(); onClose(true); }}
    // The browser can still close it (Escape twice). Sync our state.
    onClose={() => latestClose.current(false)}
    onClick={event => { if (event.target === event.currentTarget) onClose(true); }}>
    <div ref={list} id={id} className={styles.menu} role="menu" aria-label="Filter sounds" tabIndex={-1} onKeyDown={onKeyDown}
      style={place ? { left: place.left, top: place.top, maxHeight: place.height } : { visibility: "hidden" }}>
      <div className={styles.head}>
        <span className={styles.title}>Filter</span>
        <button type="button" role="menuitem" className={styles.reset} tabIndex={-1} aria-disabled={!active.length || undefined}
          aria-keyshortcuts="0 Alt+0"
          onPointerEnter={event => { if (active.length) event.currentTarget.focus({ preventScroll: true }); }}
          onClick={() => { if (active.length) onChange(ALL_SOUNDS); }}>
          Show all<kbd aria-hidden="true">0</kbd>
        </button>
      </div>
      <div className={styles.group} role="group" aria-label="Kinds">
        {/* No kind picked means all kinds */}
        <div className={styles.section} aria-hidden="true"><span>Kinds</span></div>
        {KIND_FILTERS.map(row)}
      </div>
      <div className={styles.group} role="group" aria-label="States" aria-busy={counting || undefined}>
        <div className={styles.section}>
          <span aria-hidden="true">States</span>
          {counting && <span className={styles.progress} role="progressbar" aria-label="Loading sound states"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(share * 100)} style={{ "--known": share } as CSSProperties}>
            <span aria-hidden="true">Counting…</span><i /></span>}
        </div>
        {STATE_FILTERS.map(row)}
      </div>
      <div className={styles.group} role="group" aria-label="Columns">
        <div className={styles.section} aria-hidden="true"><span>Columns</span></div>
        <button type="button" role="menuitemcheckbox" className={styles.item} tabIndex={-1} aria-checked={tracksColumn}
          title={`${tracksColumn ? "Hide" : "Show"} the Tracks column`}
          onPointerEnter={event => event.currentTarget.focus({ preventScroll: true })}
          onClick={() => changeSetting("tracksColumn", !tracksColumn)}>
          <SmallCheckIcon className={styles.check} />
          <span className={styles.icon} />
          <span className={styles.name}>Tracks</span>
        </button>
      </div>
      <div className={styles.foot}>
        <p aria-live="polite">{describeFilters(types)}</p>
        <p aria-hidden="true"><kbd>1</kbd>–<kbd>8</kbd> pick · <kbd>0</kbd> all · <kbd>{mac ? "⌥" : "Alt+"}1</kbd>… from the list</p>
      </div>
    </div>
  </dialog>;
}
