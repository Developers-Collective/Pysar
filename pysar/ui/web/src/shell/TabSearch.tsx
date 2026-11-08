import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ArchiveDocument } from "../../shared/archives";
import { TabSearchIcon } from "../icons";
import { labelText } from "./archiveLabel";
import { GameIcon } from "./GameIcon";
import { closePageMenus, onClosePageMenus } from "./menuState";
import { PlatformBadge, badgeFamily } from "./PlatformBadge";
import { groupMembers } from "./tabGroups";
import styles from "./TabSearch.module.css";
import titleBar from "./TitleBar.module.css";

type Tab = Pick<ArchiveDocument, "id" | "title" | "subtitle" | "inner" | "qualifier" | "path" | "game" | "platform" | "family" | "sdkFamily"
  | "dirty" | "group">;

/** Whether a tab matches every word of query, by its name, game, console, archives or path */
function matches(tab: Tab, members: readonly Tab[], query: string): boolean {
  const text = [labelText(tab), tab.game?.name, tab.platform, tab.path, ...members.map(member => member.inner)]
    .filter(Boolean).join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(word => text.includes(word));
}

/** The title bar's List All Tabs button, for when they don't fit the strip. Its panel finds a
    tab by name, game or console. strip has one tab per group (tabGroups.ts). */
export function TabSearch({ tabs, strip, activeId, onSelect }: {
  tabs: readonly Tab[]; strip: readonly Tab[]; activeId: string | null; onSelect(id: string): void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState<{ top: number; right: number } | null>(null);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const listId = useId();
  const shown = useMemo(() => strip.filter(tab => matches(tab, groupMembers(tabs, tab.id), query)), [strip, tabs, query]);

  const close = (refocus = true) => {
    layer.current?.close();
    setOpen(null);
    if (refocus) button.current?.focus();
  };
  useEffect(() => onClosePageMenus(() => close(false)), []);
  useLayoutEffect(() => {
    if (open && layer.current && !layer.current.open) layer.current.showModal();
  }, [open]);
  useEffect(() => setHighlight(0), [query]);

  const show = () => {
    const bounds = button.current?.getBoundingClientRect();
    if (!bounds) return;
    closePageMenus();
    setQuery("");
    setHighlight(Math.max(0, strip.findIndex(tab => groupMembers(tabs, tab.id).some(member => member.id === activeId))));
    setOpen({ top: bounds.bottom + 6, right: Math.max(8, window.innerWidth - bounds.right) });
  };
  const pick = (id: string) => {
    close();
    onSelect(id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step && shown.length) {
      event.preventDefault();
      setHighlight(index => (index + step + shown.length) % shown.length);
    } else if (event.key === "Enter" && shown[highlight]) {
      event.preventDefault();
      pick(shown[highlight]!.id);
    }
  };

  return <>
    <button ref={button} type="button" className={titleBar.menuButton} aria-label="List all tabs" aria-haspopup="dialog" aria-expanded={open !== null}
      title={`List all ${strip.length} tabs`} onClick={() => open ? close() : show()}>
      <TabSearchIcon width="20" height="20" />
    </button>
    {open && <dialog ref={layer} className={styles.layer} aria-label="All tabs"
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className={styles.panel} style={{ top: open.top, right: open.right }}>
        <input className={styles.search} type="search" autoFocus value={query} placeholder="Find a tab" spellCheck={false}
          role="combobox" aria-label="Find a tab" aria-expanded="true" aria-controls={listId}
          aria-activedescendant={shown[highlight] ? `${listId}-${shown[highlight]!.id}` : undefined}
          onChange={event => setQuery(event.target.value)} onKeyDown={onKeyDown} />
        <ul id={listId} className={styles.list} role="listbox" aria-label="Tabs">
          {shown.map((tab, index) => {
            const members = groupMembers(tabs, tab.id);
            return <li key={tab.id} id={`${listId}-${tab.id}`} role="option" className={styles.tab} aria-selected={index === highlight}
              data-active={members.some(member => member.id === activeId) || undefined}
              onPointerMove={() => setHighlight(index)} onClick={() => pick(tab.id)}>
              <GameIcon game={tab.game} />
              <span className={styles.name}>{labelText(tab)}</span>
              {members.length > 1 && <span className={styles.count}>{members.length} archives</span>}
              {members.some(member => member.dirty) && <span className={styles.edited} title="Unsaved changes" />}
              <PlatformBadge platform={tab.platform} family={badgeFamily(tab)} />
            </li>;
          })}
          {!shown.length && <li className={styles.none} role="presentation">No matching tabs. Try another search.</li>}
        </ul>
      </div>
    </dialog>}
  </>;
}
