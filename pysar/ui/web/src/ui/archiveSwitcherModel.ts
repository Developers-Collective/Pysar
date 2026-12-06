// Selection and search counts for archives sharing one tab. The header uses
// these without depending on how the switcher is rendered.

import { innerName } from "../core/workspace/archiveLabel";
import type { GroupMatch } from "../core/workspace/useGroupMatches";

/** The archive fields needed by a switcher's segments. */
export interface ArchiveMember {
  id: string;
  inner: string | null;
  dirty: boolean;
  summary: { sound_count: number };
}

/** The count and highlight shown for one segment during a search. */
export interface MemberState {
  name: string;

  /** Undefined while this archive's search has no result. */
  count: number | undefined;

  /** Undefined when no search is active or its result has not arrived. */
  hasHits: boolean | undefined;
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Return whether id is one of several archives that share a tab. */
export function sharesTab(members: readonly ArchiveMember[], id: string): boolean {
  return members.length > 1 && members.some(member => member.id === id);
}

/**
 * Return the member after or before id for an arrow key, wrapping at either
 * end. Return null for other keys. Call only for an archive in a shared tab.
 */
export function adjacentMember(members: readonly ArchiveMember[], id: string, key: string): ArchiveMember | null {
  const step = STEPS[key];
  if (step === undefined) {
    return null;
  }

  const index = members.findIndex(member => member.id === id);

  return members[(index + step + members.length) % members.length]!;
}

/** Return the name, count and hit state that a member's segment shows. */
export function memberState(member: ArchiveMember, matches: ReadonlyMap<string, GroupMatch> | null): MemberState {
  const name = member.inner ? innerName(member.inner) : member.id;
  if (!matches) {
    return { name, count: member.summary.sound_count, hasHits: undefined };
  }

  const hits = matches.get(member.id)?.total;

  return { name, count: hits, hasHits: hits === undefined ? undefined : hits > 0 };
}

/** Return the members other than id that have search hits. */
export function otherMatches(
  members: readonly ArchiveMember[],
  matches: ReadonlyMap<string, GroupMatch> | null,
  id: string,
): readonly ArchiveMember[] {
  return members.filter(member => member.id !== id && (matches?.get(member.id)?.total ?? 0) > 0);
}
