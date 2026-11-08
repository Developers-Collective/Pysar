import { createContext, useContext, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { ArrowRightIcon } from "../icons";
import { innerName } from "./archiveLabel";
import { reducedMotion } from "./tabStrip";
import type { GroupMatch } from "./useGroupMatches";
import styles from "./ArchiveSwitcher.module.css";

interface Member { id: string; inner: string | null; dirty: boolean; summary: { sound_count: number } }

export interface ArchiveGroup {
  /** The archives sharing the active tab (tabGroups.ts), in the host's order */
  members: readonly Member[];
  /** The search's hits in each of them (useGroupMatches), null without a search */
  matches: ReadonlyMap<string, GroupMatch> | null;
  select(id: string): void;
}

export const ArchiveGroupContext = createContext<ArchiveGroup>({ members: [], matches: null, select: () => {} });

// Each archive has its own header. The thumb starts where the last one left it, by the tab's archives.
const lastThumb = new Map<string, { x: number; width: number }>();

/** Whether an archive shares its tab with others, like the SDATs of a DS ROM */
export function useSharesTab(id: string): boolean {
  const { members } = useContext(ArchiveGroupContext);
  return members.length > 1 && members.some(member => member.id === id);
}

/** Segments for the archives sharing a tab, in the header. Picking one switches the tab to it.

    Renders nothing for an archive with a tab of its own. While searching, the counts are each
    archive's hits. compact drops the counts. */
export function ArchiveSwitcher({ id, compact = false }: { id: string; compact?: boolean }) {
  const { members, matches, select } = useContext(ArchiveGroupContext);
  const group = useRef<HTMLDivElement>(null);
  const shares = members.length > 1 && members.some(member => member.id === id);

  // The thumb slides under the selected segment
  useLayoutEffect(() => {
    const box = group.current;
    const selected = box?.querySelector<HTMLElement>('[aria-checked="true"]');
    // A hidden tab's header has no layout
    if (!box || !selected || !selected.offsetWidth) return;
    const key = `${compact}\n${members.map(member => member.id).join("\n")}`;
    const to = { x: selected.offsetLeft, width: selected.offsetWidth };
    const from = box.dataset.placed === undefined ? lastThumb.get(key) : undefined;
    lastThumb.set(key, to);
    const place = (at: { x: number; width: number }) => {
      box.style.setProperty("--thumb-x", `${at.x}px`);
      box.style.setProperty("--thumb-width", `${at.width}px`);
    };
    if (box.dataset.placed === undefined) {
      // Placed without the transition first, from where the last header had it
      place(from ?? to);
      void box.offsetWidth;
      box.dataset.placed = "";
    }
    place(to);
    if (box.scrollWidth > box.clientWidth) {
      box.scrollTo({ left: to.x - (box.clientWidth - to.width) / 2, behavior: reducedMotion() ? "auto" : "smooth" });
    }
  }, [id, members, matches, compact]);

  if (!shares) return null;
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = members.findIndex(member => member.id === id);
    const next = members[(index + step + members.length) % members.length]!;
    select(next.id);
    group.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.id)}"]`)?.focus();
  };
  return <div ref={group} className={styles.switcher} data-compact={compact || undefined} role="radiogroup"
    aria-label="Archives in this tab" onKeyDown={onKeyDown}>
    <span className={styles.thumb} aria-hidden="true" />
    {members.map(member => {
      const name = member.inner ? innerName(member.inner) : member.id;
      const checked = member.id === id;
      const hits = matches?.get(member.id)?.total;
      const count = matches ? hits : member.summary.sound_count;
      const counted = count === undefined ? "Searching…" : `${count.toLocaleString("en-US")} ${matches ? (count === 1 ? "match" : "matches") : count === 1 ? "sound" : "sounds"}`;
      const about = `${counted}${member.dirty ? ", edited" : ""}`;
      return <button key={member.id} type="button" role="radio" data-id={member.id} className={styles.segment} aria-checked={checked}
        data-hits={matches && hits !== undefined ? hits > 0 : undefined} tabIndex={checked ? 0 : -1} aria-label={`${name}, ${about}`}
        title={`${member.inner ?? name}\n${about}`} onClick={() => { if (!checked) select(member.id); }}>
        {member.dirty && <span className={styles.edited} aria-hidden="true" />}
        <span>{name}</span>
        {!compact && <span className={styles.count}>{count === undefined ? "…" : count.toLocaleString("en-US")}</span>}
      </button>;
    })}
  </div>;
}

/** The other archives of the tab with hits for the search, each a button that switches to it.
    For a search that found nothing in archive id. */
export function HitsElsewhere({ id }: { id: string }) {
  const { members, matches, select } = useContext(ArchiveGroupContext);
  const others = members.filter(member => member.id !== id && (matches?.get(member.id)?.total ?? 0) > 0);
  if (!matches || !others.length) return null;
  return <div className={styles.elsewhere}>
    {others.map(member => {
      const { total, names } = matches.get(member.id)!;
      const name = member.inner ? innerName(member.inner) : member.id;
      return <button key={member.id} type="button" className={styles.hit} onClick={() => select(member.id)}>
        <span className={styles.hitTitle}>{total.toLocaleString("en-US")} {total === 1 ? "match" : "matches"} in {name}</span>
        <span className={styles.hitNames}>{names.join(", ")}{total > names.length ? ", …" : ""}</span>
        <ArrowRightIcon className={styles.hitArrow} />
      </button>;
    })}
  </div>;
}
