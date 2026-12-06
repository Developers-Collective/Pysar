// The receiving side of a sound drag from another Pysar window.
//
// The host relays the other window's moves (desktop.onSoundDragOver) and drop
// (desktop.onSoundsDropped). This renders the ghost at the reported points and
// drives the same highlight and spring-load as a local drag. Anywhere in the
// window counts as the active tab. IncomingWatch clears drags the host never
// ended.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SoundDragOver } from "../../../shared/pasting";
import { DragGhost, flyGhost } from "./DragGhost";
import { measureDropScene, middleOf, tabIdAt, tabMiddle } from "./dropPlaces";
import {
  aimAt,
  currentDropHighlight,
  type DropScene,
  type DropStatus,
  dropStatus,
  dropTab,
  highlightOf,
  NO_HIGHLIGHT,
  sameTransfer,
  setDropHighlight,
  transferCount,
} from "./dropTarget";
import { IncomingWatch, SpringLoad } from "./dropTimers";
import { onSoundDragOver, onSoundsDropped } from "./pasteHost";
import { requestPaste } from "./pasteRequests";
import { accentKind } from "./pasteWords";
import type { SoundDragTab } from "./soundDragTypes";

interface IncomingDragProps {
  tabs: readonly SoundDragTab[];
  activeId: string | null;
  onSelect(id: string): void;
}

interface Shown {
  over: SoundDragOver;
  status: DropStatus;
  key: number;
}

/**
 * Show a sound drag that comes from another Pysar window. Sounds dropped on
 * this window are pasted into the tab under the pointer or the active tab.
 */
export function IncomingDrag({ tabs, activeId, onSelect }: IncomingDragProps) {
  const [shown, setShown] = useState<Shown | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const latest = useRef({ tabs, activeId, onSelect });
  latest.current = { tabs, activeId, onSelect };

  // Measured lazily, reset on layout changes.
  const scene = useRef<DropScene | null>(null);
  const over = useRef<SoundDragOver | null>(null);

  // Set while the ghost flies in after a drop. Moves reported meanwhile are
  // stale.
  const landing = useRef(false);
  const keys = useRef(0);
  const [spring] = useState(() => new SpringLoad(id => latest.current.onSelect(id)));

  const sceneNow = useCallback(() => (scene.current ??= measureDropScene(latest.current.activeId)), []);

  const aim = useCallback(
    (next: SoundDragOver) => {
      const { tabs, activeId } = latest.current;
      const { sourceId } = next.transfer;
      const place = sceneNow();
      const found = aimAt(place, next.x, next.y, sourceId, true);
      spring.hover(found?.via === "tab" ? found.id : null, activeId);
      const tab = found ? tabs.find(each => each.id === found.id) : undefined;
      const target = tab ? dropTab(tab) : null;
      const status = dropStatus(target, sourceId, next.platform, next.family);
      setDropHighlight(
        highlightOf(found, target, sourceId, next.platform, {
          from: null,
          panel: place.panel,
          spring: spring.pending,
          accent: accentKind(next.transfer.sounds),
          family: next.family,
        }),
      );
      setShown(current =>
        current && sameTransfer(current.over.transfer, next.transfer)
          ? { ...current, over: next, status }
          : { over: next, status, key: ++keys.current },
      );
    },
    [sceneNow, spring],
  );

  const leave = useCallback(() => {
    over.current = null;
    scene.current = null;
    spring.cancel();

    // Don't clear a highlight that belongs to a local drag.
    if (!currentDropHighlight().from) {
      setDropHighlight(NO_HIGHLIGHT);
    }
  }, [spring]);

  const [watch] = useState(
    () =>
      new IncomingWatch(() => {
        leave();
        setShown(null);
      }),
  );

  useEffect(
    () =>
      onSoundDragOver(next => {
        if (landing.current) {
          return;
        }

        // null ends the drag. Our own drag can also come back to us when the
        // pointer is over this window's frame but outside its page. Its local
        // ghost already covers that.
        if (!next || latest.current.tabs.some(tab => tab.id === next.transfer.sourceId)) {
          watch.stop();

          // Only clear what an incoming drag set.
          if (over.current) {
            leave();
          }
          setShown(null);
          return;
        }
        over.current = next;
        watch.heard();
        aim(next);
      }),
    [aim, leave, watch],
  );

  // Remeasure and re-aim when tabs or the active tab change.
  useLayoutEffect(() => {
    scene.current = null;
    if (over.current) {
      aim(over.current);
    }
  }, [tabs, activeId, aim]);

  // Remeasure on resize and scroll. While the other window's drag is live it
  // holds the pointer, so a local press or move hints that the drag ended
  // (IncomingWatch). Browsers synthesize zero-movement pointermoves when the
  // page changes under a still pointer. Ignore those.
  const showing = shown !== null;
  useEffect(() => {
    if (!showing) {
      return;
    }

    const measureAgain = () => {
      scene.current = null;
    };
    const pointer = (event: PointerEvent) => {
      if (event.type === "pointerdown" || event.movementX || event.movementY) {
        watch.pointer();
      }
    };
    window.addEventListener("resize", measureAgain);
    window.addEventListener("scroll", measureAgain, true);
    window.addEventListener("pointermove", pointer, true);
    window.addEventListener("pointerdown", pointer, true);
    return () => {
      window.removeEventListener("resize", measureAgain);
      window.removeEventListener("scroll", measureAgain, true);
      window.removeEventListener("pointermove", pointer, true);
      window.removeEventListener("pointerdown", pointer, true);
    };
  }, [showing, watch]);

  // Drop into the hit-tested tab under the point, else the active tab. Never
  // the source. The host doesn't send a leave first, so the ghost is still
  // showing and can fly in.
  useEffect(
    () =>
      onSoundsDropped(drop => {
        const place = sceneNow();
        watch.stop();
        leave();
        const onTab = tabIdAt(drop.x, drop.y);
        const target = onTab ?? latest.current.activeId;
        const element = ghost.current;
        if (!target || target === drop.transfer.sourceId) {
          setShown(null);
          return;
        }
        landing.current = true;
        const paste = () => {
          landing.current = false;
          setShown(null);
          requestPaste(drop.transfer, target);
        };
        const to = onTab ? tabMiddle(onTab) : place.panel ? middleOf(place.panel) : null;
        if (element && to) {
          flyGhost(element, drop, to, paste);
        } else {
          paste();
        }
      }),
    [sceneNow, leave, watch],
  );

  useEffect(
    () => () => {
      spring.cancel();
      watch.stop();
      if (over.current) {
        setDropHighlight(NO_HIGHLIGHT);
      }
    },
    [spring, watch],
  );

  return (
    shown && (
      <DragGhost
        key={shown.key}
        sounds={shown.over.transfer.sounds}
        count={transferCount(shown.over.transfer)}
        platform={shown.over.platform}
        status={shown.status}
        at={shown.over}
        smooth
        ghostRef={ghost}
      />
    )
  );
}
