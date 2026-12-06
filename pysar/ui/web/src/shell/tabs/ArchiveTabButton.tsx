import type { ReactElement, KeyboardEvent as ReactKeyboardEvent } from "react";
import { isMac } from "../../core/common";
import { labelPath, labelText } from "../../core/workspace/archiveLabel";
import { stepIndex } from "../../core/workspace/tabOrder";
import { GameIcon } from "../../ui/GameIcon";
import { FileBadge } from "../../ui/PlatformBadge";
import type { ArchiveTabItemProps } from "./ArchiveTabItem";
import styles from "./ArchiveTabs.module.css";
import { TabLabel } from "./TabParts";
import { archivePanelId, archiveTabId } from "./tabHandoff";

// The keys that moveStep handles, for aria-keyshortcuts.
const MOVE_KEYS = "Control+Shift+PageUp Control+Shift+PageDown";
const MAC_MOVE_KEYS = "Meta+Shift+ArrowLeft Meta+Shift+ArrowRight Control+Shift+PageUp Control+Shift+PageDown";

type TabButtonProps = Pick<
  ArchiveTabItemProps,
  "tab" | "index" | "tabs" | "activeId" | "buttons" | "press" | "actions" | "showMenu" | "dragEvents"
>;

/** Show the tab's focusable label and handle its keyboard navigation. */
export function ArchiveTabButton(props: TabButtonProps): ReactElement {
  const { tab, activeId, buttons, actions } = props;
  const { select: onSelect } = actions;

  const active = tab.id === activeId;
  const unsaved = tab.dirty || Boolean(tab.sequenceDraftCount);

  // The tooltip reveals truncated names and the path behind custom names.
  const tooltip = `${labelText(tab)}\n${labelPath(tab)}`;

  const keepButton = (element: HTMLButtonElement | null): void => {
    if (element) {
      buttons.current.set(tab.id, element);
    } else {
      buttons.current.delete(tab.id);
    }
  };

  return (
    <button
      ref={keepButton}
      className={styles.tab}
      type="button"
      role="tab"
      id={archiveTabId(tab.id)}
      aria-controls={archivePanelId(tab.id)}
      aria-selected={active}
      aria-haspopup="menu"
      tabIndex={active ? 0 : -1}
      title={tooltip}
      aria-description={unsaved ? "Unsaved changes" : undefined}
      aria-keyshortcuts={isMac() ? MAC_MOVE_KEYS : MOVE_KEYS}
      onClick={() => onSelect(tab.id)}
      onKeyDown={event => tabKeyDown(props, event)}
    >
      {tab.file && <FileBadge file={tab.file} />}
      <GameIcon game={tab.game} />
      <TabLabel tab={tab} />
      {unsaved && <span className={styles.dirty} title="Unsaved changes" aria-hidden="true" />}
    </button>
  );
}

function tabKeyDown(props: TabButtonProps, event: ReactKeyboardEvent<HTMLButtonElement>): void {
  const { tab, index, tabs, buttons, press, actions, showMenu, dragEvents } = props;
  const { select: onSelect, close: onClose } = actions;
  const { moveWithKeys } = dragEvents;

  // Open the tab menu below the tab.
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
    if (to !== index && !press.current?.started) {
      moveWithKeys(tab.id, to);
    }

    return;
  }

  if (event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }

  if (event.key === "Delete") {
    event.preventDefault();
    onClose(tab.id);
    return;
  }

  const next = focusIndex(event.key, index, tabs.length);
  if (next === null) {
    return;
  }

  event.preventDefault();
  const nextTab = tabs[next]!;
  onSelect(nextTab.id);
  buttons.current.get(nextTab.id)?.focus({ preventScroll: true });
}

/** Return the tab index that an arrow, Home or End key moves to, else null. */
function focusIndex(key: string, index: number, count: number): number | null {
  switch (key) {
    case "ArrowLeft":
      return (index - 1 + count) % count;
    case "ArrowRight":
      return (index + 1) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * Return -1 for a shortcut that moves the tab left, 1 for one that moves it
 * right and 0 for any other key.
 *
 * Ctrl+Shift+PageUp and Ctrl+Shift+PageDown work on every platform. macOS also
 * accepts Cmd+Shift+Left and Cmd+Shift+Right.
 */
function moveStep(event: ReactKeyboardEvent): number {
  if (event.altKey || !event.shiftKey) {
    return 0;
  }

  if (event.ctrlKey && !event.metaKey && (event.key === "PageUp" || event.key === "PageDown")) {
    return event.key === "PageUp" ? -1 : 1;
  }

  if (isMac() && event.metaKey && !event.ctrlKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    return event.key === "ArrowLeft" ? -1 : 1;
  }

  return 0;
}
