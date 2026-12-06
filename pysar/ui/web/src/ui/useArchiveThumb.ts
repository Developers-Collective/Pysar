import { type RefObject, useLayoutEffect, useRef } from "react";
import { reducedMotion } from "../core/workspace/tabStrip";
import type { GroupMatch } from "../core/workspace/useGroupMatches";
import type { ArchiveMember } from "./archiveSwitcherModel";

type Thumb = { x: number; width: number };

// Each archive mounts its own header. Keep the previous position across
// those mounts so switching archives continues the same thumb animation.
const lastThumb = new Map<string, Thumb>();

/** Position the thumb before paint and keep the selected segment in view. */
export function useArchiveThumb(
  id: string,
  members: readonly ArchiveMember[],
  matches: ReadonlyMap<string, GroupMatch> | null,
  compact: boolean,
): RefObject<HTMLDivElement | null> {
  const group = useRef<HTMLDivElement>(null);

  // Search counts and compact mode change segment widths. Measure again
  // for those changes as well as when the selected archive changes.
  useLayoutEffect(() => {
    const box = group.current;
    const selected = box?.querySelector<HTMLElement>('[aria-checked="true"]');

    // A hidden tab's header has no layout.
    if (!box || !selected || !selected.offsetWidth) {
      return;
    }

    const key = `${compact}\n${members.map(member => member.id).join("\n")}`;
    const to = { x: selected.offsetLeft, width: selected.offsetWidth };
    const firstPlace = box.dataset.placed === undefined;
    const from = lastThumb.get(key);
    lastThumb.set(key, to);

    if (firstPlace) {
      placeThumb(box, from ?? to);

      // Flush the starting position before enabling the CSS transition.
      // Otherwise a newly mounted header slides in from the start.
      void box.offsetWidth;
      box.dataset.placed = "";
    }

    placeThumb(box, to);

    if (box.scrollWidth > box.clientWidth) {
      box.scrollTo({
        left: to.x - (box.clientWidth - to.width) / 2,
        behavior: reducedMotion() ? "auto" : "smooth",
      });
    }
  }, [id, members, matches, compact]);

  return group;
}

function placeThumb(box: HTMLDivElement, at: Thumb): void {
  box.style.setProperty("--thumb-x", `${at.x}px`);
  box.style.setProperty("--thumb-width", `${at.width}px`);
}
