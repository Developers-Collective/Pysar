import { useCallback, useContext, type KeyboardEvent, type ReactNode } from "react";
import { showError } from "../shell/ArchiveErrors";
import { innerName, labelPath, labelText } from "../shell/archiveLabel";
import { ArchiveSwitcher, useSharesTab } from "../shell/ArchiveSwitcher";
import { badgeFamily, PlatformBadge } from "../shell/PlatformBadge";
import { GameIcon } from "../shell/GameIcon";
import type { ArchiveTab } from "../shell/useArchiveTabs";
import { RevealSoundContext } from "../sounds/revealSound";
import styles from "./panel.module.css";

// Building blocks the main-area views share, styled to match the sound list.

// Same wording as the sound list's Type column
const TYPE_LABELS: Record<string, string> = { SEQ: "SEQ", WAVE: "WAVE", STRM: "STREAM" };
const TYPE_NAMES: Record<string, string> = { SEQ: "Sequence", WAVE: "Wave", STRM: "Stream" };

/** A sound's type as a colored pill, like the sound list's */
export function TypePill({ type }: { type: string | null | undefined }) {
  if (!type) return null;
  return <span className={styles.type} data-type={type} title={TYPE_NAMES[type]}>{TYPE_LABELS[type] ?? type}</span>;
}

/** A view's header line, like the sound list's. actions go at the end. */
export function ViewHeader({ id, title, count, archive, actions }: {
  id: string; title: string; count?: string | number | null; archive: ArchiveTab; actions?: ReactNode;
}) {
  // Inner archive name for one in a ROM, else the tab title. The full label and path show on hover.
  // An archive sharing its tab is named by the segments after it.
  const name = useSharesTab(archive.id) ? null : archive.inner ? innerName(archive.inner) : archive.title;
  const where = `${labelText(archive)}\n${labelPath(archive)}`;
  return <header className={styles.header}>
    <h1 id={id} className={styles.title}>
      <span>{title}</span>
      {count !== undefined && count !== null && count !== "" && <span className={styles.titleCount}>
        <span aria-hidden="true">·</span> {typeof count === "number" ? count.toLocaleString("en-US") : count}</span>}
    </h1>
    <span className={styles.archive} title={where}><PlatformBadge platform={archive.platform} family={badgeFamily(archive)} /><GameIcon game={archive.game} />{name && <span className={styles.archiveName}>{name}</span>}</span>
    <ArchiveSwitcher id={archive.id} compact />
    {actions && <div className={styles.headerActions}>{actions}</div>}
  </header>;
}

/** Heading for one section of a view. hint is the title's tooltip. */
export function SectionHeading({ icon, title, count, hint, actions, id }: {
  icon?: ReactNode; title: ReactNode; count?: string | number | null; hint?: string; actions?: ReactNode; id?: string;
}) {
  return <div className={styles.sectionHeading}>
    {icon && <span className={styles.sectionIcon}>{icon}</span>}
    <h2 id={id} className={styles.sectionTitle} title={hint}>{title}</h2>
    {count !== undefined && count !== null && <span className={styles.count}>{typeof count === "number" ? count.toLocaleString("en-US") : count}</span>}
    {actions && <span className={styles.sectionActions}>{actions}</span>}
  </div>;
}

/** Placeholder for a view with nothing to show */
export function EmptyState({ icon, title, tone, compact, children }: {
  icon: ReactNode; title: string; tone?: "good"; compact?: boolean; children?: ReactNode;
}) {
  return <div className={styles.empty} role="status" data-tone={tone} data-compact={compact || undefined}>
    <span className={styles.emptyIcon}>{icon}</span>
    <p className={styles.emptyTitle}>{title}</p>
    {children && <div className={styles.emptyText}>{children}</div>}
  </div>;
}

/** Moves focus with ↑ ↓ Home End between the rows in container that match selector. Returns
    whether it handled the key. */
export function moveBetweenRows(event: KeyboardEvent, container: HTMLElement | null, selector: string): boolean {
  if (!container || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return false;
  const rows = [...container.querySelectorAll<HTMLElement>(selector)];
  const at = rows.findIndex(row => row === document.activeElement || row.contains(document.activeElement));
  if (!rows.length) return false;
  const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1
    : at < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowUp" ? -1 : 1)));
  event.preventDefault();
  rows[next]?.focus();
  rows[next]?.scrollIntoView({ block: "nearest" });
  return true;
}

/** Returns a function that selects and scrolls to a sound in the sound list (revealSound.ts).
    soundId is the sound's current id. Returns null where nothing hosts the list, e.g. a test
    harness. */
export function useShowSound(archiveId: string): ((soundId: number) => void) | null {
  const reveal = useContext(RevealSoundContext);
  const show = useCallback((soundId: number) => {
    if (!reveal) return;
    void window.desktop.getSoundRow(archiveId, soundId).then(row => { if (row) reveal(archiveId, row); },
      error => showError("Couldn't show the sound in the list", error));
  }, [reveal, archiveId]);
  return reveal ? show : null;
}
