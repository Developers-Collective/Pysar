import type { FocusEvent, ReactElement } from "react";
import { ArchiveTabItem } from "./ArchiveTabItem";
import styles from "./ArchiveTabs.module.css";
import type { ArchiveTabStripState, TabStripOptions } from "./useArchiveTabStrip";

interface TabStripViewportProps extends Pick<TabStripOptions, "tabs" | "activeId" | "actions" | "onDetach"> {
  state: ArchiveTabStripState;
}

/** Show the scrollable tab list between the strip's overflow arrows. */
export function TabStripViewport({ tabs, activeId, actions, onDetach, state }: TabStripViewportProps): ReactElement {
  const { viewport, buttons, focusWithin, measure, press, drag, dragEvents } = state;
  const { renaming, soundDrop, showMenu, renamed } = state;

  const onFocusCapture = (): void => {
    focusWithin.current = true;
  };

  // Closing the focused tab blurs it without a new target. focusWithin stays
  // true then and the strip gives focus to the next active tab.
  const onBlurCapture = (event: FocusEvent<HTMLDivElement>): void => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
      focusWithin.current = false;
    }
  };

  return (
    <div
      ref={viewport}
      role="tablist"
      aria-label="Open archives"
      className={styles.list}
      data-dragging={drag ? true : undefined}
      data-sound-drag={soundDrop.dragging || undefined}
      // The stylesheet picks the highlight color by this sound type.
      data-sound-accent={soundDrop.accent}
      onScroll={measure}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
    >
      {tabs.map((tab, index) => (
        <ArchiveTabItem
          key={tab.id}
          tab={tab}
          index={index}
          tabs={tabs}
          activeId={activeId}
          soundDrop={soundDrop}
          renaming={renaming}
          dragEvents={dragEvents}
          buttons={buttons}
          press={press}
          actions={actions}
          showMenu={showMenu}
          renamed={renamed}
          onDetach={onDetach}
        />
      ))}
    </div>
  );
}
