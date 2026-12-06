// Navigation between the active tab's views. A narrow sidebar shows icons
// with tooltips. A wider sidebar also shows names and counts.
//
// While the status bar is hidden, Problems shows a warning badge and History
// shows an unsaved dot. Counts for banks, groups and players appear beside
// their names.
//
// The nav is one Tab stop with a roving tabindex. Its context menu shows or
// hides the names.

import {
  type CSSProperties,
  type FocusEvent,
  type MouseEvent,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
import { useSettings } from "../../core/settings/settings";
import { COMPACT_WIDTH, navMax, rovingIndex, toggledWidth } from "../../core/workspace/navLayout";
import { useProblemCount } from "../../core/workspace/sidebarData";
import { contentViews, NAV_BOTTOM, NAV_TOOLS, type NavItem, viewName } from "../../core/workspace/sidebarState";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { TabMenu, type TabMenuItem } from "../../ui/menus/TabMenu";
import { resizeSidebarLabel } from "../../ui/shellWords";
import { SidebarResizeHandle } from "../../ui/sidebar/SidebarResizeHandle";
import { NavButton } from "./NavButton";
import { navMarks } from "./navModel";
import styles from "./SidebarNav.module.css";
import { useNavResize } from "./useNavResize";
import { useTooltip } from "./useTooltip";

export const NAV_ID = "sidebar-nav";

interface SidebarNavProps {
  archive: ArchiveTab | null;
  shown: boolean;

  /** Saved resting width in px. A narrow window may show the nav narrower. */
  width: number;
  windowWidth: number;

  /** ID of the active tab's panel, for aria-controls. */
  controls?: string;

  /** Open a tab view or use "info" to show archive Details. */
  onSelect(item: NavItem): void;

  /** Whether Details shows the archive and Archive info is marked current. */
  infoShown: boolean;

  /** Save a resting width chosen by dragging the edge or using the menu. */
  onWidth(width: number): void;

  /**
   * Receive true when an edge drag starts and false when it ends. The layout
   * turns off its width easing during the drag.
   */
  onResizeActiveChange(active: boolean): void;
  navRef?: Ref<HTMLElement>;
}

/** Show resizable navigation for the active tab with keyboard focus support. */
export function SidebarNav({
  archive,
  shown,
  width,
  windowWidth,
  controls,
  onSelect,
  infoShown,
  onWidth,
  onResizeActiveChange,
  navRef,
}: SidebarNavProps): ReactElement | null {
  const content = contentViews(archive?.family);
  const views: NavItem[] = [...content, ...NAV_TOOLS, ...NAV_BOTTOM];
  const current = archive?.view ?? null;
  const buttons = useRef(new Map<NavItem, HTMLButtonElement>());

  const { drag, shownWidthNow, labeled, resizeActive, resize } = useNavResize({
    width,
    windowWidth,
    onWidth,
    onResizeActiveChange,
  });

  // The roving Tab stop: the focused view, else the active one.
  const [focused, setFocused] = useState<NavItem | null>(null);
  const stop = focused ?? current ?? views[0]!;
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const tooltip = useTooltip(!labeled && shown && !menu && drag === null);

  const { statusBar } = useSettings();
  const problems = useProblemCount(statusBar ? null : (archive?.id ?? null));
  const dirty = !statusBar && (archive?.dirty ?? false);
  const marks = navMarks(archive, problems, dirty);
  const navStyle = { "--nav-width": `${shownWidthNow}px` } as CSSProperties;

  const toggleNames = (): void => onWidth(toggledWidth(width));
  const menuItems: TabMenuItem[] = [{ title: labeled ? "Hide names" : "Show names", run: toggleNames }];

  function onKeyDown(event: ReactKeyboardEvent): void {
    if (event.key === "Escape") {
      tooltip.hide();
      return;
    }

    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      const bounds = (event.target as HTMLElement).getBoundingClientRect();
      tooltip.hide();
      setMenu({ x: bounds.right + 4, y: bounds.top });
    } else {
      const at = views.findIndex(each => buttons.current.get(each) === document.activeElement);
      const next = rovingIndex(views.length, at, event.key);
      if (next === null) {
        return;
      }

      buttons.current.get(views[next]!)?.focus();
    }

    event.preventDefault();
    event.stopPropagation();
  }

  // Leaving the views drops the remembered focus, so the active view is the
  // Tab stop again.
  const onViewsBlur = (event: FocusEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setFocused(null);
    }
  };

  const onContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    event.preventDefault();
    tooltip.hide();
    setMenu({ x: event.clientX, y: event.clientY });
  };

  const item = (each: NavItem): ReactElement => (
    <NavButton
      key={each}
      each={each}
      mark={marks[each]}
      active={each === "info" ? infoShown : each === current}
      name={viewName(each, archive?.family)}
      stop={stop}
      controls={controls}
      buttons={buttons}
      tooltip={tooltip}
      setFocused={setFocused}
      onSelect={onSelect}
    />
  );

  return (
    <nav
      ref={navRef}
      id={NAV_ID}
      className={styles.nav}
      data-shown={shown}
      data-labeled={labeled}
      data-dragging={drag !== null}
      style={navStyle}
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
          onBlur={onViewsBlur}
          onContextMenu={onContextMenu}
        >
          {content.map(item)}
          <span className={styles.spring} />
          {NAV_TOOLS.map(item)}
          {NAV_BOTTOM.map(item)}
        </div>
      </div>
      {shown && (
        <SidebarResizeHandle
          className={styles.handle}
          side="left"
          panelId={NAV_ID}
          label={resizeSidebarLabel("Navigation")}
          width={shownWidthNow}
          min={COMPACT_WIDTH}
          max={navMax(windowWidth)}
          onResize={resize}
          onReset={toggleNames}
          onResizeActiveChange={resizeActive}
        />
      )}
      {menu && <TabMenu x={menu.x} y={menu.y} label="Sidebar" items={menuItems} onClose={() => setMenu(null)} />}
      {tooltip.element}
    </nav>
  );
}

/** Return the viewport width in CSS px, updated when the window resizes. */
export function useWindowWidth(): number {
  const [width, setWidth] = useState(window.innerWidth);

  useEffect(() => {
    const update = (): void => setWidth(window.innerWidth);
    window.addEventListener("resize", update);

    return () => window.removeEventListener("resize", update);
  }, []);

  return width;
}
