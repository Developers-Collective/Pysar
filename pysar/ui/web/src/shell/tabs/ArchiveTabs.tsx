import type { CSSProperties, ReactElement } from "react";
import type { TabDrop } from "../../../shared/archives";
import { withKeys } from "../../core/commands/commandTable";
import { labelText } from "../../core/workspace/archiveLabel";
import { MIN_TAB_WIDTH, type StripTab, TAB_GAP, TAB_WIDTH, type TabActions } from "../../core/workspace/tabStrip";
import { ChevronLeftIcon, ChevronRightIcon, NewTabIcon } from "../../ui/icons";
import { TabMenu } from "../../ui/menus/TabMenu";
import { tabMenuLabel } from "../../ui/shellWords";
import styles from "./ArchiveTabs.module.css";
import { TabGhost } from "./TabParts";
import { TabStripViewport } from "./TabStripViewport";
import { tabMenuItems } from "./tabMenuItems";
import { useArchiveTabStrip } from "./useArchiveTabStrip";

interface ArchiveTabsProps {
  tabs: readonly StripTab[];
  activeId: string | null;
  opening: boolean;

  /** More than one window lets a lone tab be dragged to another window. */
  windowCount: number;
  actions: TabActions;

  /** Move a tab to another window and resolve to whether it left this one. */
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;

  /** Report overflow so the title bar can show its List all tabs button. */
  onOverflowChange?(overflow: boolean): void;
}

/** Show the archive tab strip with dragging and tab actions. */
export function ArchiveTabs({
  tabs,
  activeId,
  opening,
  windowCount,
  actions,
  onDetach,
  onOverflowChange,
}: ArchiveTabsProps): ReactElement {
  const state = useArchiveTabStrip({ tabs, activeId, windowCount, actions, onDetach, onOverflowChange });
  const { openButton, track, scroll, moveScroll, fileDrop } = state;
  const { menu, menuTab, setRenaming, closeMenu, drag, dragged } = state;
  const { open: onOpen, rename: onRename, close: onClose, closeOthers: onCloseOthers, reveal: onReveal } = actions;

  const several = tabs.length > 1;
  const stripWidth = tabs.length * TAB_WIDTH + Math.max(0, tabs.length - 1) * TAB_GAP;
  const sizes = {
    "--tab-min-width": `${MIN_TAB_WIDTH}px`,
    "--tab-width": `${TAB_WIDTH}px`,
    "--tabs-width": `${stripWidth}px`,
    "--tab-gap": `${TAB_GAP}px`,
  } as CSSProperties;
  const menuActions = { onDetach, startRename: setRenaming, onRename, onClose, onCloseOthers, onReveal };

  return (
    <div ref={fileDrop.ref} className={styles.row} data-file-drop={fileDrop.over || undefined} style={sizes}>
      <div ref={track} className={styles.track} data-overflow={scroll.overflow}>
        <button
          className={styles.scrollButton}
          type="button"
          hidden={!scroll.overflow}
          disabled={!scroll.left}
          aria-label="Scroll tabs left"
          title="Scroll tabs left"
          onClick={() => moveScroll(-1)}
        >
          <ChevronLeftIcon width="16" height="16" strokeWidth={1.5} />
        </button>
        <TabStripViewport tabs={tabs} activeId={activeId} actions={actions} onDetach={onDetach} state={state} />
        <button
          className={styles.scrollButton}
          type="button"
          hidden={!scroll.overflow}
          disabled={!scroll.right}
          aria-label="Scroll tabs right"
          title="Scroll tabs right"
          onClick={() => moveScroll(1)}
        >
          <ChevronRightIcon width="16" height="16" strokeWidth={1.5} />
        </button>
      </div>
      <button
        ref={openButton}
        className={styles.newTab}
        type="button"
        aria-label="Open archive"
        title={withKeys("Open archive", "file.open")}
        disabled={opening}
        onClick={onOpen}
      >
        <NewTabIcon width="18" height="18" />
      </button>
      {drag?.ghost && dragged && <TabGhost tab={dragged} ghost={drag.ghost} several={several} />}
      {menu && menuTab && (
        <TabMenu
          x={menu.x}
          y={menu.y}
          label={tabMenuLabel(labelText(menuTab))}
          items={tabMenuItems(menuTab, several, menuActions)}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}
