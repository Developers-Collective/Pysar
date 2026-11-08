import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { TabDrop } from "../../shared/archives";
import { ChevronLeftIcon, ChevronRightIcon, NewTabIcon, PopOutIcon, SmallCloseIcon } from "../icons";
import styles from "./ArchiveTabs.module.css";
import { PlatformBadge, badgeFamily } from "./PlatformBadge";
import { GameIcon } from "./GameIcon";
import { labelPath, labelText, renameTo } from "./archiveLabel";
import { shiftAside, stepIndex } from "./tabOrder";
import { TabMenu } from "./TabMenu";
import { tabMenuItems } from "./tabMenuItems";
import { RenameField, TabGhost, TabLabel } from "./TabParts";
import { MIN_TAB_WIDTH, reducedMotion, TAB_GAP, TAB_WIDTH, type StripTab, type TabActions } from "./tabStrip";
import { useTabDrag, type Press } from "./useTabDrag";
import { currentDropHighlight, subscribeDropHighlight } from "../pasting/dropTarget";
import { isMac, shortcut } from "../common";

export const archiveTabId = (id: string) => `tab-${id}`;
export const archivePanelId = (id: string) => `panel-${id}`;

interface ArchiveTabsProps {
  tabs: readonly StripTab[];
  activeId: string | null;
  opening: boolean;
  /** With more than one window, a window's only tab can be dragged into another */
  windowCount: number;
  actions: TabActions;
  /** Moves a tab out of the window, to drop if given. Resolves to whether it left. */
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;
  /** Told whether the tabs no longer fit the strip, for the title bar's List All Tabs */
  onOverflowChange?(overflow: boolean): void;
}

/** -1, 1 or 0 for the tab-move keys: ⌘⇧←/→ on macOS, Ctrl+Shift+PageUp/PageDown (as in Firefox and Chrome) everywhere */
function moveStep(event: ReactKeyboardEvent): number {
  if (event.altKey || !event.shiftKey) return 0;
  if (event.ctrlKey && !event.metaKey && (event.key === "PageUp" || event.key === "PageDown")) return event.key === "PageUp" ? -1 : 1;
  if (isMac() && event.metaKey && !event.ctrlKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    return event.key === "ArrowLeft" ? -1 : 1;
  }
  return 0;
}

export function ArchiveTabs({ tabs, activeId, opening, windowCount, actions, onDetach, onOverflowChange }: ArchiveTabsProps) {
  const { select: onSelect, close: onClose, move: onMove, open: onOpen, closeOthers: onCloseOthers, reveal: onReveal, rename: onRename,
    placed: onPlaced } = actions;
  const openButton = useRef<HTMLButtonElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const focusWithin = useRef(false);
  const [scroll, setScroll] = useState({ overflow: false, left: false, right: false });
  useEffect(() => onOverflowChange?.(scroll.overflow), [scroll.overflow, onOverflowChange]);
  const press = useRef<Press | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // The tab being renamed inline
  const [renaming, setRenaming] = useState<string | null>(null);
  const order = tabs.map(tab => tab.id).join("\n");
  const canLeave = tabs.length > 1 || windowCount > 1;
  // A sound drag over the strip highlights the tab under the pointer (src/pasting/dropTarget.ts)
  const soundDrop = useSyncExternalStore(subscribeDropHighlight, currentDropHighlight);

  const measure = useCallback(() => {
    const area = track.current;
    const list = viewport.current;
    if (!area || !list) return;
    const next = {
      // Measure against the full track width without the arrows. Otherwise their own width
      // could keep an almost-full strip stuck in overflow mode.
      overflow: tabs.length * MIN_TAB_WIDTH + Math.max(0, tabs.length - 1) * TAB_GAP > area.clientWidth + 1,
      left: list.scrollLeft > 1,
      right: list.scrollLeft + list.clientWidth < list.scrollWidth - 1,
    };
    setScroll((old) => old.overflow === next.overflow && old.left === next.left && old.right === next.right ? old : next);
  }, [tabs.length]);

  const revealActive = useCallback(() => {
    const list = viewport.current;
    const item = activeId ? buttons.current.get(activeId)?.parentElement : null;
    // During a drag, useTabDrag scrolls the strip
    if (!list || !item || press.current?.started) return;
    const bounds = item.getBoundingClientRect();
    const visible = list.getBoundingClientRect();
    if (bounds.left < visible.left) list.scrollLeft -= visible.left - bounds.left;
    else if (bounds.right > visible.right) list.scrollLeft += bounds.right - visible.right;
  }, [activeId]);

  useLayoutEffect(() => {
    const area = track.current;
    const list = viewport.current;
    if (!area || !list) return;
    const observer = new ResizeObserver(() => {
      revealActive();
      measure();
    });
    observer.observe(area);
    observer.observe(list);
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY) || list!.scrollWidth <= list!.clientWidth) return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? list!.clientWidth : 1;
      list!.scrollLeft += event.deltaY * scale;
    }
    list.addEventListener("wheel", wheel, { passive: false });
    return () => {
      observer.disconnect();
      list.removeEventListener("wheel", wheel);
    };
  }, [measure, revealActive]);

  useLayoutEffect(() => {
    if (focusWithin.current && document.activeElement === document.body) {
      (activeId ? buttons.current.get(activeId) : openButton.current)?.focus({ preventScroll: true });
    }
    revealActive();
    measure();
  }, [activeId, tabs.length, scroll.overflow, revealActive, measure]);

  function moveScroll(direction: number) {
    const list = viewport.current;
    if (!list) return;
    list.scrollBy({
      left: direction * Math.max(MIN_TAB_WIDTH, list.clientWidth * .75),
      behavior: reducedMotion() ? "auto" : "smooth",
    });
  }

  const { drag, pointerDown, pointerMove, pointerUp, pointerCancel, lostPointerCapture, clickCapture, moveWithKeys } = useTabDrag({
    tabs, order, activeId, windowCount, canLeave, viewport, buttons, press, onSelect, onMove, onDetach, onPlaced });

  function showMenu(id: string, x: number, y: number) {
    if (press.current?.started || drag) return;
    setMenu({ id, x, y });
  }

  function closeMenu() {
    const id = menu?.id;
    setMenu(null);
    // Refocus the tab unless the picked item moved focus elsewhere
    requestAnimationFrame(() => {
      if (id && (document.activeElement === document.body || !document.activeElement)) buttons.current.get(id)?.focus({ preventScroll: true });
    });
  }

  /** typed is null when cancelled with Escape. refocus is true when finished by keyboard. */
  function renamed(tab: StripTab, typed: string | null, refocus: boolean) {
    setRenaming(null);
    const name = typed === null ? undefined : renameTo(typed, tab.title);
    if (name !== undefined) onRename(tab.id, name);
    if (refocus) requestAnimationFrame(() => buttons.current.get(tab.id)?.focus({ preventScroll: true }));
  }

  const menuTab = menu ? tabs.find(tab => tab.id === menu.id) : undefined;
  const dragged = drag?.ghost ? tabs.find(tab => tab.id === drag.id) : undefined;

  return (
    <div className={styles.row} style={{
      "--tab-min-width": `${MIN_TAB_WIDTH}px`,
      "--tab-width": `${TAB_WIDTH}px`,
      "--tabs-width": `${tabs.length * TAB_WIDTH + Math.max(0, tabs.length - 1) * TAB_GAP}px`,
      "--tab-gap": `${TAB_GAP}px`,
    } as CSSProperties}>
      <div ref={track} className={styles.track} data-overflow={scroll.overflow}>
        <button className={styles.scrollButton} type="button" hidden={!scroll.overflow} disabled={!scroll.left} aria-label="Scroll tabs left" title="Scroll tabs left" onClick={() => moveScroll(-1)}>
          <ChevronLeftIcon width="16" height="16" strokeWidth={1.5} />
        </button>
        <div
          ref={viewport}
          role="tablist"
          aria-label="Open archives"
          className={styles.list}
          data-dragging={drag ? true : undefined}
          data-sound-drag={soundDrop.dragging || undefined}
          // The highlight color, by sound type (ArchiveTabs.module.css)
          data-sound-accent={soundDrop.accent}
          onScroll={measure}
          onFocusCapture={() => { focusWithin.current = true; }}
          onBlurCapture={(event) => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focusWithin.current = false;
          }}
        >
          {tabs.map((tab, index) => (
            <div
              key={tab.id}
              className={styles.item}
              data-active={tab.id === activeId}
              data-dirty={(tab.dirty || Boolean(tab.sequenceDraftCount))}
              data-dragging={drag?.id === tab.id || undefined}
              data-detached={(drag?.id === tab.id && drag.detached) || undefined}
              data-can-leave={tabs.length > 1 || undefined}
              // src/pasting/dropPlaces.ts finds drop targets by this
              data-tab-id={tab.id}
              data-drop-target={soundDrop.tab?.id === tab.id ? soundDrop.tab.kind : undefined}
              data-spring-load={(soundDrop.tab?.id === tab.id && soundDrop.tab.spring) || undefined}
              // Presses on a tab never start a window drag
              data-no-drag
              role="presentation"
              style={drag ? { transform: `translateX(${drag.id === tab.id ? drag.dx
                : shiftAside(index, drag.from, drag.detached ? tabs.length - 1 : drag.to, drag.size)}px)` } : undefined}
              onPointerDown={(event) => pointerDown(event, tab.id, index)}
              onPointerMove={pointerMove}
              onPointerUp={pointerUp}
              onPointerCancel={pointerCancel}
              onLostPointerCapture={lostPointerCapture}
              onClickCapture={clickCapture}
              onAuxClick={(event) => {
                if (event.button === 1) { event.preventDefault(); onClose(tab.id); }
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                showMenu(tab.id, event.clientX, event.clientY);
              }}
            >
              {renaming === tab.id ? (
                <span className={styles.tab} data-renaming="">
                  <PlatformBadge platform={tab.platform} family={badgeFamily(tab)} />
                  <GameIcon game={tab.game} />
                  <RenameField initial={tab.title} label={`Name of the ${labelText(tab)} tab`} onDone={(typed, refocus) => renamed(tab, typed, refocus)} />
                </span>
              ) : <button
                ref={(element) => { if (element) buttons.current.set(tab.id, element); else buttons.current.delete(tab.id); }}
                className={styles.tab}
                type="button"
                role="tab"
                id={archiveTabId(tab.id)}
                aria-controls={archivePanelId(tab.id)}
                aria-selected={tab.id === activeId}
                aria-haspopup="menu"
                tabIndex={tab.id === activeId ? 0 : -1}
                // The whole name, which may be cut off, and the path, since the title may be a custom name
                title={`${labelText(tab)}\n${labelPath(tab)}`}
                aria-description={(tab.dirty || Boolean(tab.sequenceDraftCount)) ? "Unsaved changes" : undefined}
                aria-keyshortcuts={isMac()
                  ? "Meta+Shift+ArrowLeft Meta+Shift+ArrowRight Control+Shift+PageUp Control+Shift+PageDown"
                  : "Control+Shift+PageUp Control+Shift+PageDown"}
                onClick={() => onSelect(tab.id)}
                onKeyDown={(event) => {
                  // Open the tab menu below the tab
                  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                    event.preventDefault();
                    const bounds = event.currentTarget.getBoundingClientRect();
                    showMenu(tab.id, bounds.left, bounds.bottom + 4);
                    return;
                  }
                  const step = moveStep(event);
                  if (step) {
                    event.preventDefault();
                    const to = stepIndex(index, step, tabs.length);
                    if (to !== index && !press.current?.started) moveWithKeys(tab.id, to);
                    return;
                  }
                  if (event.altKey || event.ctrlKey || event.metaKey) return;
                  let next: number;
                  if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
                  else if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
                  else if (event.key === "Home") next = 0;
                  else if (event.key === "End") next = tabs.length - 1;
                  else if (event.key === "Delete") { event.preventDefault(); onClose(tab.id); return; }
                  else return;
                  event.preventDefault();
                  const nextTab = tabs[next]!;
                  onSelect(nextTab.id);
                  buttons.current.get(nextTab.id)?.focus({ preventScroll: true });
                }}
              >
                <PlatformBadge platform={tab.platform} family={badgeFamily(tab)} />
                <GameIcon game={tab.game} />
                <TabLabel tab={tab} />
                {(tab.dirty || Boolean(tab.sequenceDraftCount)) && <span className={styles.dirty} title="Unsaved changes" aria-hidden="true" />}
              </button>}
              {/* Shows on hover */}
              <button className={styles.popOut} type="button" tabIndex={-1} aria-label={`Open ${labelText(tab)} in new window`}
                title="Open in new window" onClick={() => void onDetach(tab.id)}>
                <PopOutIcon width="12" height="12" />
              </button>
              <button className={styles.close} type="button" tabIndex={tab.id === activeId ? 0 : -1} aria-label={`Close ${labelText(tab)}`} title={`Close ${labelText(tab)}`} onClick={() => onClose(tab.id)}>
                <SmallCloseIcon width="12" height="12" strokeWidth={1.3} />
              </button>
            </div>
          ))}
        </div>
        <button className={styles.scrollButton} type="button" hidden={!scroll.overflow} disabled={!scroll.right} aria-label="Scroll tabs right" title="Scroll tabs right" onClick={() => moveScroll(1)}>
          <ChevronRightIcon width="16" height="16" strokeWidth={1.5} />
        </button>
      </div>
      <button ref={openButton} className={styles.newTab} type="button" aria-label="Open archive" title={`Open archive (${shortcut("O")})`} disabled={opening} onClick={onOpen}>
        <NewTabIcon width="18" height="18" />
      </button>
      {/* A tab dragged off the strip */}
      {drag?.ghost && dragged && <TabGhost tab={dragged} ghost={drag.ghost} several={tabs.length > 1} />}
      {menu && menuTab && <TabMenu x={menu.x} y={menu.y} label={`${labelText(menuTab)} tab`} items={tabMenuItems(menuTab, tabs.length > 1, { onDetach, startRename: setRenaming, onRename, onClose, onCloseOthers, onReveal })} onClose={closeMenu} />}
    </div>
  );
}
