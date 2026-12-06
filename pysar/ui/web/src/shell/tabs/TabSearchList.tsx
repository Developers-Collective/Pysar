import type { ReactElement } from "react";
import { labelText } from "../../core/workspace/archiveLabel";
import { groupMembers } from "../../core/workspace/tabGroups";
import { GameIcon } from "../../ui/GameIcon";
import { FileBadge, PlatformBadge } from "../../ui/PlatformBadge";
import { badgeFamily } from "../../ui/platformBadgeModel";
import { NO_MATCHING_TABS } from "../../ui/shellWords";
import { archiveCount } from "../shellWords";
import styles from "./TabSearch.module.css";
import type { TabSearchProps, TabSearchState } from "./useTabSearch";

interface TabSearchListProps extends Pick<TabSearchProps, "tabs" | "activeId"> {
  state: TabSearchState;
}

/** Show the matching tabs with group counts and the keyboard highlight. */
export function TabSearchList({ tabs, activeId, state }: TabSearchListProps): ReactElement {
  const { listId, shown, highlight, setHighlight, pick } = state;

  return (
    <ul id={listId} className={styles.list} role="listbox" aria-label="Tabs">
      {shown.map((tab, index) => {
        const members = groupMembers(tabs, tab.id);
        const holdsActive = members.some(member => member.id === activeId);
        const unsaved = members.some(member => member.dirty);

        return (
          <li
            key={tab.id}
            id={`${listId}-${tab.id}`}
            role="option"
            className={styles.tab}
            aria-selected={index === highlight}
            data-active={holdsActive || undefined}
            onPointerMove={() => setHighlight(index)}
            onClick={() => pick(tab.id)}
          >
            <GameIcon game={tab.game} />
            <span className={styles.name}>{labelText(tab)}</span>
            {members.length > 1 && <span className={styles.count}>{archiveCount(members.length)}</span>}
            {unsaved && <span className={styles.edited} title="Unsaved changes" />}
            <PlatformBadge platform={tab.platform} family={badgeFamily(tab)} />
            {tab.file && <FileBadge file={tab.file} />}
          </li>
        );
      })}
      {!shown.length && (
        <li className={styles.none} role="presentation">
          {NO_MATCHING_TABS}
        </li>
      )}
    </ul>
  );
}
