// Building blocks the main-area views share, styled to match the sound list.

import { type KeyboardEvent, type ReactElement, type ReactNode, useCallback, useContext } from "react";
import { showError } from "../../core/pageErrors";
import { count as formatCount } from "../../core/wording/words";
import { getSoundRow } from "../../core/workspace/archiveHost";
import { RevealSoundContext } from "../../core/workspace/revealSound";
import type { ArchiveTab } from "../../core/workspace/useArchiveTabs";
import { ArchiveSwitcher } from "../ArchiveSwitcher";
import { GameIcon } from "../GameIcon";
import { PlatformBadge } from "../PlatformBadge";
import { badgeFamily } from "../platformBadgeModel";
import { SHOW_FAILED } from "../sidebar/sidebarWords";
import styles from "./panel.module.css";
import { nextRow, TYPE_LABELS, TYPE_NAMES } from "./panelModel";

type Count = string | number | null | undefined;

/** Format a heading's count. Numbers get thousands separators. */
function countText(count: Count): string | null {
  if (count === undefined || count === null) {
    return null;
  }

  return typeof count === "number" ? formatCount(count) : count;
}

/** Show a sound's type as a colored pill matching the sound list. */
export function TypePill({ type }: { type: string | null | undefined }): ReactElement | null {
  if (!type) {
    return null;
  }

  return (
    <span className={styles.type} data-type={type} title={TYPE_NAMES[type]}>
      {TYPE_LABELS[type] ?? type}
    </span>
  );
}

interface ViewHeaderProps {
  /** The heading's ID, for the view's aria-labelledby. */
  id: string;
  title: string;

  /** Shown after the title. An empty string shows nothing. */
  count?: Count;
  archive: ArchiveTab;

  /** Controls at the end of the header line. */
  actions?: ReactNode;
}

/** Render a view's header line, like the sound list's. */
export function ViewHeader({ id, title, count, archive, actions }: ViewHeaderProps): ReactElement {
  const shownCount = countText(count);

  return (
    <header className={styles.header}>
      <GameIcon game={archive.game} />
      <h1 id={id} className={styles.title}>
        <span>{title}</span>
        {shownCount && <span className={styles.titleCount}>{shownCount}</span>}
      </h1>
      <PlatformBadge platform={archive.platform} family={badgeFamily(archive)} />
      <ArchiveSwitcher id={archive.id} compact />
      {actions && <div className={styles.headerActions}>{actions}</div>}
    </header>
  );
}

interface SectionHeadingProps {
  icon?: ReactNode;
  title: ReactNode;
  count?: Count;

  /** The title's tooltip. */
  hint?: string;
  actions?: ReactNode;
  id?: string;
}

/** Render the heading of one section of a view. */
export function SectionHeading({ icon, title, count, hint, actions, id }: SectionHeadingProps): ReactElement {
  const shownCount = countText(count);

  return (
    <div className={styles.sectionHeading}>
      {icon && <span className={styles.sectionIcon}>{icon}</span>}
      <h2 id={id} className={styles.sectionTitle} title={hint}>
        {title}
      </h2>
      {shownCount !== null && <span className={styles.count}>{shownCount}</span>}
      {actions && <span className={styles.sectionActions}>{actions}</span>}
    </div>
  );
}

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  tone?: "good";

  /** Take less room, for a note above other content. */
  compact?: boolean;
  children?: ReactNode;
}

/** Show a placeholder when a view has no content. */
export function EmptyState({ icon, title, tone, compact, children }: EmptyStateProps): ReactElement {
  return (
    <div className={styles.empty} role="status" data-tone={tone} data-compact={compact || undefined}>
      <span className={styles.emptyIcon}>{icon}</span>
      <p className={styles.emptyTitle}>{title}</p>
      {children && <div className={styles.emptyText}>{children}</div>}
    </div>
  );
}

const ROW_KEYS = ["ArrowUp", "ArrowDown", "Home", "End"];

/** Focus a matching row with arrow keys. Return whether the key was used. */
export function moveBetweenRows(event: KeyboardEvent, container: HTMLElement | null, selector: string): boolean {
  if (!container || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return false;
  }

  if (!ROW_KEYS.includes(event.key)) {
    return false;
  }

  const rows = [...container.querySelectorAll<HTMLElement>(selector)];
  if (!rows.length) {
    return false;
  }

  const at = rows.findIndex(row => row === document.activeElement || row.contains(document.activeElement));
  const next = nextRow(event.key, at, rows.length);
  event.preventDefault();
  rows[next]?.focus();
  rows[next]?.scrollIntoView({ block: "nearest" });

  return true;
}

/**
 * Return a function that selects and reveals a sound by its current ID in the
 * sound list. Returns null where no sound list can show the sound.
 */
export function useShowSound(archiveId: string): ((soundId: number) => void) | null {
  const reveal = useContext(RevealSoundContext);
  const show = useCallback(
    (soundId: number) => {
      if (!reveal) {
        return;
      }

      void getSoundRow(archiveId, soundId).then(
        row => {
          if (row) {
            reveal(archiveId, row);
          }
        },
        error => showError(SHOW_FAILED, error),
      );
    },
    [reveal, archiveId],
  );

  return reveal ? show : null;
}
