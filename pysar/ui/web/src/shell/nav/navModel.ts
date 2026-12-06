// Badge visibility follows the status bar setting and archive counts.
// Counts for ordinary views appear beside names, not on collapsed icons.

import { plural } from "../../core/wording/words";
import type { NavItem } from "../../core/workspace/sidebarState";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";

/** The count or unsaved marker shown beside a navigation item. */
export interface NavMark {
  count?: number;
  tone?: "warning";
  dot?: boolean;
  detail: string;
}

/**
 * Build counts and dots for navigation badges with their tooltip text.
 *
 * Pass null for problems and false for dirty when the status bar shows them.
 */
export function navMarks(
  archive: ArchiveTab | null,
  problems: number | null,
  dirty: boolean,
): Partial<Record<NavItem, NavMark>> {
  const summary = archive?.summary;
  const marks: Partial<Record<NavItem, NavMark>> = {
    banks: counted(summary?.bank_count, "bank"),
    groups: counted(summary?.group_count, "group"),
    players: counted(summary?.player_count, "player"),
  };

  if (problems) {
    marks.problems = { count: problems, tone: "warning", detail: plural(problems, "problem") };
  }

  if (dirty) {
    marks.history = { dot: true, detail: "Unsaved changes" };
  }

  return marks;
}

function counted(count: number | undefined, noun: string): NavMark | undefined {
  return count ? { count, detail: plural(count, noun) } : undefined;
}
