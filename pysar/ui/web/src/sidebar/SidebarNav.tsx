import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { ViewIcon } from "../icons";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { SidebarResizeHandle } from "../shell/SidebarResizeHandle";
import { TabMenu, type TabMenuItem } from "../shell/TabMenu";
import { useProblemCount } from "./sidebarData";
import { COMPACT_WIDTH, dragWidth, isLabeled, navMax, restWidth, rovingIndex, shownWidth, steppedWidth, toggledWidth } from "./navLayout";
import { NAV_BOTTOM, contentViews, NAV_TOOLS, viewName, type NavItem } from "./sidebarState";
import { plural } from "../common";
import styles from "./SidebarNav.module.css";
import viewColors from "./viewColors.module.css";

// The left sidebar's flat icon nav. Each icon switches the main area to one of the active tab's
// views (sidebarState.ts). Narrow, it shows icons only with the name in a tooltip. Dragged wider,
// it shows names and counts too (navLayout.ts).
//
// Problems gets a count badge in the warning color and History a dot while there are unsaved
// changes. Bank, group and player counts only show next to the names.
//
// The nav is one Tab stop with a roving tabindex. The context menu toggles the names.

export const NAV_ID = "sidebar-nav";
/** Hover delay before an icon's tooltip shows, in ms */
const TOOLTIP_DELAY = 350;

interface SidebarNavProps {
  archive: ArchiveTab | null;
  shown: boolean;
  /** Resting width from the saved layout. A narrow window may show it narrower (shownWidth). */
  width: number;
  windowWidth: number;
  /** id of the active tab's panel, for aria-controls */
  controls?: string;
  /** A view of the tab, or "info" for the archive inspector */
  onSelect(item: NavItem): void;
  /** The inspector shows the archive, which marks Archive Info as current */
  infoShown: boolean;
  /** A new resting width, from dragging the edge or the menu */
  onWidth(width: number): void;
  /** True while the edge is dragged. The layout turns its width easing off then. */
  onResizeActiveChange(active: boolean): void;
  navRef?: Ref<HTMLElement>;
}

export function SidebarNav({ archive, shown, width, windowWidth, controls, onSelect, infoShown, onWidth, onResizeActiveChange, navRef }: SidebarNavProps) {
  const content = contentViews(archive?.family);
  const views: NavItem[] = [...content, ...NAV_TOOLS, ...NAV_BOTTOM];
  const current = archive?.view ?? null;
  const buttons = useRef(new Map<NavItem, HTMLButtonElement>());
  // Live width during an edge drag. restWidth() snaps it on release.
  const [drag, setDrag] = useState<number | null>(null);
  const dragging = useRef(false);
  const dragged = useRef<number | null>(null);
  const shownWidthNow = drag ?? shownWidth(width, windowWidth);
  const labeled = isLabeled(shownWidthNow);
  // The roving Tab stop: the focused view, else the active one
  const [focused, setFocused] = useState<NavItem | null>(null);
  const stop = focused ?? current ?? views[0]!;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const tooltip = useTooltip(!labeled && shown && !menu && drag === null);

  const problems = useProblemCount(archive?.id ?? null);
  const dirty = archive?.dirty ?? false;
  const summary = archive?.summary;
  const counted = (count: number | undefined, noun: string) => count ? { count, detail: plural(count, noun) } : undefined;
  const marks: Partial<Record<NavItem, { count?: number; tone?: "warning"; dot?: boolean; detail: string }>> = {
    banks: counted(summary?.bank_count, "bank"),
    groups: counted(summary?.group_count, "group"),
    players: counted(summary?.player_count, "player"),
    ...(problems ? { problems: { count: problems, tone: "warning" as const, detail: plural(problems, "problem") } } : {}),
    ...(dirty ? { history: { dot: true, detail: "Unsaved changes" } } : {}),
  };

  const onWidthRef = useRef(onWidth);
  onWidthRef.current = onWidth;
  const onActiveRef = useRef(onResizeActiveChange);
  onActiveRef.current = onResizeActiveChange;
  // Keep this stable: the handle's effect cleanup calls it with false whenever it changes.
  // A drag can also end with more than one false. A press without movement keeps the width.
  const resizeActive = useCallback((active: boolean) => {
    onActiveRef.current(active);
    if (active) {
      dragging.current = true;
      dragged.current = null;
      return;
    }
    if (!dragging.current) return;
    dragging.current = false;
    const width = dragged.current;
    dragged.current = null;
    setDrag(null);
    if (width !== null) onWidthRef.current(restWidth(width));
  }, []);

  function resize(requested: number) {
    if (dragging.current) {
      const next = dragWidth(requested, windowWidth);
      dragged.current = next;
      setDrag(next);
    } else {
      onWidth(steppedWidth(shownWidthNow, requested));
    }
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    const at = views.findIndex(each => buttons.current.get(each) === document.activeElement);
    if (event.key === "Escape") {
      tooltip.hide();
      return;
    }
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      const bounds = (event.target as HTMLElement).getBoundingClientRect();
      tooltip.hide();
      setMenu({ x: bounds.right + 4, y: bounds.top });
    } else {
      const next = rovingIndex(views.length, at, event.key);
      if (next === null) return;
      buttons.current.get(views[next]!)?.focus();
    }
    event.preventDefault();
    event.stopPropagation();
  }

  const menuItems: TabMenuItem[] = [{ title: labeled ? "Hide names" : "Show names", run: () => onWidth(toggledWidth(width)) }];

  function item(each: NavItem) {
    const mark = marks[each];
    const active = each === "info" ? infoShown : each === current;
    const name = viewName(each, archive?.family);
    return (
      <button
        key={each}
        ref={element => { if (element) buttons.current.set(each, element); else buttons.current.delete(each); }}
        type="button"
        className={`${styles.item} ${viewColors.colored}`}
        data-view={each}
        data-active={active}
        aria-label={name}
        aria-description={mark?.detail}
        aria-current={active ? "page" : undefined}
        aria-controls={controls}
        tabIndex={each === stop ? 0 : -1}
        onClick={() => { tooltip.hide(); onSelect(each); }}
        onFocus={event => { setFocused(each); tooltip.focus(event.currentTarget, name, mark?.detail); }}
        onBlur={tooltip.hide}
        onPointerEnter={event => tooltip.hover(event.currentTarget, name, mark?.detail)}
        onPointerLeave={tooltip.hide}
      >
        <span className={styles.icon}>
          <ViewIcon view={each} />
          {mark?.count !== undefined && mark.tone && <span className={styles.badge} data-tone={mark.tone} aria-hidden="true">{badgeText(mark.count)}</span>}
          {mark?.dot && <span className={styles.dot} aria-hidden="true" />}
        </span>
        <span className={styles.name} aria-hidden="true">{name}</span>
        {mark?.count !== undefined && <span className={styles.count} data-tone={mark.tone} aria-hidden="true">{mark.count.toLocaleString("en-US")}</span>}
        {mark?.dot && <span className={styles.nameDot} aria-hidden="true" />}
      </button>
    );
  }

  return (
    <nav
      ref={navRef}
      id={NAV_ID}
      className={styles.nav}
      data-shown={shown}
      data-labeled={labeled}
      data-dragging={drag !== null}
      style={{ "--nav-width": `${shownWidthNow}px` } as CSSProperties}
      aria-label="Sidebar"
      aria-hidden={!shown}
      inert={!shown}
    >
      <div className={styles.clipper}>
        <div
          className={styles.views}
          role="toolbar"
          aria-orientation="vertical"
          aria-label="Views"
          onKeyDown={onKeyDown}
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null); }}
          onContextMenu={event => { event.preventDefault(); tooltip.hide(); setMenu({ x: event.clientX, y: event.clientY }); }}
        >
          {content.map(item)}
          <span className={styles.divider} aria-hidden="true" />
          {NAV_TOOLS.map(item)}
          <span className={styles.spring} />
          {NAV_BOTTOM.map(item)}
        </div>
      </div>
      {shown && <SidebarResizeHandle className={styles.handle} side="left" panelId={NAV_ID} title="Navigation"
        width={shownWidthNow} min={COMPACT_WIDTH} max={navMax(windowWidth)}
        onResize={resize} onReset={() => onWidth(toggledWidth(width))} onResizeActiveChange={resizeActive} />}
      {menu && <TabMenu x={menu.x} y={menu.y} label="Sidebar" items={menuItems} onClose={() => setMenu(null)} />}
      {tooltip.element}
    </nav>
  );
}

function badgeText(count: number) {
  return count > 99 ? "99+" : String(count);
}

/** Tooltip for the icons while the names are hidden. Shows after TOOLTIP_DELAY on hover and at
    once on keyboard focus. Portaled to the body to sit above the rest of the window. */
function useTooltip(enabled: boolean) {
  const [tip, setTip] = useState<{ x: number; y: number; name: string; detail: string | undefined } | null>(null);
  const timer = useRef(0);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setTip(null);
  }, []);
  useEffect(() => { if (!enabled) hide(); }, [enabled, hide]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  function place(target: HTMLElement, name: string, detail: string | undefined) {
    const bounds = target.getBoundingClientRect();
    setTip({ x: bounds.right + 8, y: bounds.top + bounds.height / 2, name, detail });
  }

  return {
    hide,
    hover(target: HTMLElement, name: string, detail: string | undefined) {
      if (!enabled) return;
      window.clearTimeout(timer.current);
      // Moving between icons skips the delay
      if (tip) place(target, name, detail);
      else timer.current = window.setTimeout(() => place(target, name, detail), TOOLTIP_DELAY);
    },
    focus(target: HTMLElement, name: string, detail: string | undefined) {
      if (enabled && target.matches(":focus-visible")) place(target, name, detail);
    },
    element: tip && createPortal(
      <div className={styles.tooltip} style={{ left: tip.x, top: tip.y }} aria-hidden="true">
        <span>{tip.name}</span>
        {tip.detail && <span className={styles.tooltipDetail}>{tip.detail}</span>}
      </div>, document.body),
  };
}

/** window.innerWidth, updated on resize */
export function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return width;
}
