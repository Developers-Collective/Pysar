import { createContext, type KeyboardEvent, type ReactElement, useContext } from "react";
import { count as formatCount } from "../core/wording/words";
import { innerName } from "../core/workspace/archiveLabel";
import type { GroupMatch } from "../core/workspace/useGroupMatches";
import styles from "./ArchiveSwitcher.module.css";
import { type ArchiveMember, adjacentMember, memberState, otherMatches, sharesTab } from "./archiveSwitcherModel";
import { ArrowRightIcon } from "./icons";
import { hitNames, hitsIn, memberAbout, memberLabel, memberTitle } from "./shellWords";
import { useArchiveThumb } from "./useArchiveThumb";

/** The archives sharing the active tab and how to switch between them. */
export interface ArchiveGroup {
  /** In the host's tab order. */
  members: readonly ArchiveMember[];

  /** Search hits by archive. Null when no search is active. */
  matches: ReadonlyMap<string, GroupMatch> | null;
  select(id: string): void;
}

export const ArchiveGroupContext = createContext<ArchiveGroup>({ members: [], matches: null, select: () => {} });

/** Return whether an archive shares its tab, like the SDATs inside a DS ROM. */
export function useSharesTab(id: string): boolean {
  const { members } = useContext(ArchiveGroupContext);

  return sharesTab(members, id);
}

/**
 * Switch between a tab's archives. Hide counts in compact headers.
 *
 * Show search hits instead of sound counts while searching. Render nothing
 * for an archive with a tab of its own.
 */
export function ArchiveSwitcher({ id, compact = false }: { id: string; compact?: boolean }): ReactElement | null {
  const { members, matches, select } = useContext(ArchiveGroupContext);
  const group = useArchiveThumb(id, members, matches, compact);
  if (!sharesTab(members, id)) {
    return null;
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    const next = adjacentMember(members, id, event.key);
    if (!next) {
      return;
    }

    event.preventDefault();
    select(next.id);
    group.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.id)}"]`)?.focus();
  };

  return (
    <div
      ref={group}
      className={styles.switcher}
      data-compact={compact || undefined}
      role="radiogroup"
      aria-label="Archives in this tab"
      onKeyDown={onKeyDown}
    >
      <span className={styles.thumb} aria-hidden="true" />
      {members.map(member => (
        <ArchiveSegment
          key={member.id}
          member={member}
          matches={matches}
          checked={member.id === id}
          compact={compact}
          select={select}
        />
      ))}
    </div>
  );
}

interface ArchiveSegmentProps {
  member: ArchiveMember;
  matches: ArchiveGroup["matches"];
  checked: boolean;
  compact: boolean;
  select: ArchiveGroup["select"];
}

function ArchiveSegment({ member, matches, checked, compact, select }: ArchiveSegmentProps): ReactElement {
  const { name, count, hasHits } = memberState(member, matches);
  const about = memberAbout(count, Boolean(matches), member.dirty);
  const countText = count === undefined ? "…" : formatCount(count);

  const onClick = (): void => {
    if (!checked) {
      select(member.id);
    }
  };

  return (
    <button
      type="button"
      role="radio"
      data-id={member.id}
      className={styles.segment}
      aria-checked={checked}
      data-hits={hasHits}
      tabIndex={checked ? 0 : -1}
      aria-label={memberLabel(name, about)}
      title={memberTitle(member.inner ?? name, about)}
      onClick={onClick}
    >
      {member.dirty && <span className={styles.edited} aria-hidden="true" />}
      <span>{name}</span>
      {!compact && <span className={styles.count}>{countText}</span>}
    </button>
  );
}

/** Offer other archives with search hits when the current archive has none. */
export function HitsElsewhere({ id }: { id: string }): ReactElement | null {
  const { members, matches, select } = useContext(ArchiveGroupContext);
  const others = otherMatches(members, matches, id);
  if (!matches || others.length === 0) {
    return null;
  }

  return (
    <div className={styles.elsewhere}>
      {others.map(member => {
        const { total, names } = matches.get(member.id)!;
        const name = member.inner ? innerName(member.inner) : member.id;

        return (
          <button key={member.id} type="button" className={styles.hit} onClick={() => select(member.id)}>
            <span className={styles.hitTitle}>{hitsIn(total, name)}</span>
            <span className={styles.hitNames}>{hitNames(names, total)}</span>
            <ArrowRightIcon className={styles.hitArrow} />
          </button>
        );
      })}
    </div>
  );
}
