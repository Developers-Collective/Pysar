import type { CSSProperties, MouseEvent, ReactElement, RefObject } from "react";
import type { TabDrop } from "../../../shared/archives";
import { labelText } from "../../core/workspace/archiveLabel";
import { shiftAside } from "../../core/workspace/tabOrder";
import type { StripTab, TabActions } from "../../core/workspace/tabStrip";
import type { DropHighlight } from "../../features/pasting/dropTarget";
import { GameIcon } from "../../ui/GameIcon";
import { PopOutIcon, SmallCloseIcon } from "../../ui/icons";
import { FileBadge } from "../../ui/PlatformBadge";
import { closeLabel, popOutLabel, renameTabLabel } from "../../ui/shellWords";
import { ArchiveTabButton } from "./ArchiveTabButton";
import styles from "./ArchiveTabs.module.css";
import { RenameField } from "./TabParts";
import type { Drag, Press } from "./tabDragTypes";
import type { TabDrag } from "./useTabDrag";

/** Values shared by a tab's label and its drag container. */
export interface ArchiveTabItemProps {
  tab: StripTab;
  index: number;
  tabs: readonly StripTab[];
  activeId: string | null;
  soundDrop: DropHighlight;
  renaming: string | null;
  dragEvents: TabDrag;
  buttons: RefObject<Map<string, HTMLButtonElement>>;
  press: RefObject<Press | null>;
  actions: TabActions;
  showMenu(id: string, x: number, y: number): void;
  renamed(tab: StripTab, typed: string | null, refocus: boolean): void;
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;
}

/** Render a tab with inline renaming and browser-style keyboard navigation. */
export function ArchiveTabItem({
  tab,
  index,
  tabs,
  activeId,
  soundDrop,
  renaming,
  dragEvents,
  buttons,
  press,
  actions,
  showMenu,
  renamed,
  onDetach,
}: ArchiveTabItemProps): ReactElement {
  const { close: onClose } = actions;
  const { drag, pointerDown, pointerMove, pointerUp, pointerCancel, lostPointerCapture, clickCapture } = dragEvents;

  const label = labelText(tab);
  const closeText = closeLabel(label);
  const active = tab.id === activeId;
  const held = drag?.id === tab.id;
  const soundOver = soundDrop.tab?.id === tab.id ? soundDrop.tab : undefined;

  let style: CSSProperties | undefined;
  if (drag) {
    style = { transform: `translateX(${dragShift(drag, tab.id, index, tabs.length)}px)` };
  }

  // Middle click closes the tab, as in a browser.
  const onAuxClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.button === 1) {
      event.preventDefault();
      onClose(tab.id);
    }
  };

  const onContextMenu = (event: MouseEvent<HTMLDivElement>): void => {
    event.preventDefault();
    showMenu(tab.id, event.clientX, event.clientY);
  };

  return (
    <div
      className={styles.item}
      data-active={active}
      data-dirty={tab.dirty || Boolean(tab.sequenceDraftCount)}
      data-dragging={held || undefined}
      data-detached={(held && drag?.detached) || undefined}
      data-can-leave={tabs.length > 1 || undefined}
      // The paste feature's dropPlaces.ts finds drop targets by this id.
      data-tab-id={tab.id}
      data-drop-target={soundOver?.kind}
      data-spring-load={soundOver?.spring || undefined}
      // Presses on a tab never start a window drag.
      data-no-drag
      role="presentation"
      style={style}
      onPointerDown={event => pointerDown(event, tab.id, index)}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={pointerCancel}
      onLostPointerCapture={lostPointerCapture}
      onClickCapture={clickCapture}
      onAuxClick={onAuxClick}
      onContextMenu={onContextMenu}
    >
      {renaming === tab.id ? (
        <span className={styles.tab} data-renaming="">
          {tab.file && <FileBadge file={tab.file} />}
          <GameIcon game={tab.game} />
          <RenameField
            initial={tab.title}
            label={renameTabLabel(label)}
            onDone={(typed, refocus) => renamed(tab, typed, refocus)}
          />
        </span>
      ) : (
        <ArchiveTabButton
          tab={tab}
          index={index}
          tabs={tabs}
          activeId={activeId}
          buttons={buttons}
          press={press}
          actions={actions}
          showMenu={showMenu}
          dragEvents={dragEvents}
        />
      )}
      {/* Shows on hover */}
      <button
        className={styles.popOut}
        type="button"
        tabIndex={-1}
        aria-label={popOutLabel(label)}
        title="Open in new window"
        onClick={() => void onDetach(tab.id)}
      >
        <PopOutIcon width="12" height="12" />
      </button>
      <button
        className={styles.close}
        type="button"
        tabIndex={active ? 0 : -1}
        aria-label={closeText}
        title={closeText}
        onClick={() => onClose(tab.id)}
      >
        <SmallCloseIcon width="12" height="12" strokeWidth={1.3} />
      </button>
    </div>
  );
}

/**
 * Return how far in px a tab is drawn from its slot during a drag. The held
 * tab follows the pointer and the tabs it passes move aside.
 */
function dragShift(drag: Drag, id: string, index: number, count: number): number {
  if (drag.id === id) {
    return drag.dx;
  }

  // A detached tab leaves the strip. The tabs after it close the gap as if it
  // had moved to the end.
  const to = drag.detached ? count - 1 : drag.to;
  return shiftAside(index, drag.from, to, drag.size);
}
