import { type RefObject, useRef, useState, useSyncExternalStore } from "react";
import type { TabDrop } from "../../../shared/archives";
import { type FileDrop, useFileDrop } from "../../core/drops/fileDrops";
import { showError } from "../../core/pageErrors";
import { renameTo } from "../../core/workspace/archiveLabel";
import type { StripTab, TabActions } from "../../core/workspace/tabStrip";
import { currentDropHighlight, type DropHighlight, subscribeDropHighlight } from "../../features/pasting/dropTarget";
import { singleFilesHost } from "../../features/singleFiles/singleFilesHost";
import { OPEN_FILES_FAILED } from "../shellWords";
import type { Drag, Press } from "./tabDragTypes";
import { useOpenableExtensions } from "./tabHost";
import { type TabDrag, useTabDrag } from "./useTabDrag";
import { type TabScroll, useTabScroll } from "./useTabScroll";

/** Open tabs and the window actions available from their strip. */
export interface TabStripOptions {
  tabs: readonly StripTab[];
  activeId: string | null;

  /** More than one window lets a lone tab be dragged to another window. */
  windowCount: number;
  actions: TabActions;

  /** Move a tab to another window and resolve to whether it left this one. */
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;

  /** Report overflow so the title bar can show its List all tabs button. */
  onOverflowChange?(overflow: boolean): void;
}

/** Shared state for strip rendering, tab gestures and the context menu. */
export interface ArchiveTabStripState extends TabScroll {
  press: RefObject<Press | null>;
  menu: TabMenuPosition | null;

  /** The ID of the tab being renamed inline. */
  renaming: string | null;
  setRenaming(id: string | null): void;
  fileDrop: FileDrop<HTMLDivElement>;
  soundDrop: DropHighlight;
  dragEvents: TabDrag;
  drag: Drag | null;

  /** The tab whose context menu is open. */
  menuTab: StripTab | undefined;

  /** The tab dragged off the strip. Its ghost follows the pointer. */
  dragged: StripTab | undefined;

  /** Open a tab's context menu at a viewport point. Ignored during a drag. */
  showMenu(id: string, x: number, y: number): void;

  /** Close the context menu and refocus its tab if focus fell to the body. */
  closeMenu(): void;

  /**
   * End inline renaming and apply the typed name. typed is null when Escape
   * cancels the rename. refocus is true when Enter or Escape ended it and the
   * tab should take focus back.
   */
  renamed(tab: StripTab, typed: string | null, refocus: boolean): void;
}

/** The tab whose menu is open and the menu's position in viewport px. */
interface TabMenuPosition {
  id: string;
  x: number;
  y: number;
}

/** Keep tab menus and inline renaming connected to the strip's drag state. */
export function useArchiveTabStrip({
  tabs,
  activeId,
  windowCount,
  actions,
  onDetach,
  onOverflowChange,
}: TabStripOptions): ArchiveTabStripState {
  const { select: onSelect, move: onMove, rename: onRename, placed: onPlaced } = actions;
  const press = useRef<Press | null>(null);
  const scrolling = useTabScroll({ tabs, activeId, press, onOverflowChange });
  const { viewport, buttons } = scrolling;

  const [menu, setMenu] = useState<TabMenuPosition | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  // Files dropped on the strip open in their own tabs, including files the
  // active archive would accept as sounds.
  const openable = useOpenableExtensions();
  const fileDrop = useFileDrop<HTMLDivElement>(
    (paths, _point, others) => {
      singleFilesHost.open([...paths, ...others]).catch((reason: unknown) => showError(OPEN_FILES_FAILED, reason));
    },
    { extensions: openable },
  );

  // A sound drag over the strip highlights the tab under the pointer.
  const soundDrop = useSyncExternalStore(subscribeDropHighlight, currentDropHighlight);

  const order = tabs.map(tab => tab.id).join("\n");
  const canLeave = tabs.length > 1 || windowCount > 1;
  const dragEvents = useTabDrag({
    tabs,
    order,
    activeId,
    windowCount,
    canLeave,
    viewport,
    buttons,
    press,
    onSelect,
    onMove,
    onDetach,
    onPlaced,
  });
  const { drag } = dragEvents;

  function showMenu(id: string, x: number, y: number): void {
    if (press.current?.started || drag) {
      return;
    }

    setMenu({ id, x, y });
  }

  function closeMenu(): void {
    const id = menu?.id;
    setMenu(null);

    // Refocus the tab unless the picked item moved focus elsewhere.
    requestAnimationFrame(() => {
      if (id && (document.activeElement === document.body || !document.activeElement)) {
        buttons.current.get(id)?.focus({ preventScroll: true });
      }
    });
  }

  function renamed(tab: StripTab, typed: string | null, refocus: boolean): void {
    setRenaming(null);

    const name = typed === null ? undefined : renameTo(typed, tab.title);
    if (name !== undefined) {
      onRename(tab.id, name);
    }

    if (refocus) {
      requestAnimationFrame(() => buttons.current.get(tab.id)?.focus({ preventScroll: true }));
    }
  }

  const menuTab = menu ? tabs.find(tab => tab.id === menu.id) : undefined;
  const dragged = drag?.ghost ? tabs.find(tab => tab.id === drag.id) : undefined;

  return {
    ...scrolling,
    press,
    menu,
    renaming,
    setRenaming,
    fileDrop,
    soundDrop,
    dragEvents,
    drag,
    menuTab,
    dragged,
    showMenu,
    closeMenu,
    renamed,
  };
}
