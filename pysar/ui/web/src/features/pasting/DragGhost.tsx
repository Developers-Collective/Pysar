// The drag ghost (a fanned card stack with a count badge and a status chip) and
// the drop outline over the active tab's list (WorkspaceDropZone).
//
// Local drags use SoundDragGhost. useSoundDrag moves it by writing its
// transform each frame. Drags from other windows render DragGhost from
// IncomingDrag at the points the host reports.

import { type Ref, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { TransferSound } from "../../../shared/pasting";
import { count as formatCount } from "../../core/wording/words";
import { ArrowRightIcon, DropIcon, DuplicateIcon, KindIcon, PlatformIcon, TabIcon } from "../../ui/icons";
import { PlatformBadge } from "../../ui/PlatformBadge";
import styles from "./DragGhost.module.css";
import { currentDropHighlight, type DropStatus, PREVIEW_SOUNDS, subscribeDropHighlight } from "./dropTarget";
import { accentKind } from "./pasteWords";
import type { SoundDrag } from "./SoundDrag";

/** Ghost offset from the pointer, below and to the right like the system's. */
const GHOST_OFFSET = { x: 14, y: 10 };

// Center of the top card's icon. The fly-in animation aims this point at the
// target. Must match .body's transform-origin in DragGhost.module.css.
const ICON = { x: 19, y: 17 };
const FLY_MS = 180;
const BACK_MS = 340;

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

interface GhostPoint {
  x: number;
  y: number;
}

/** The ghost's transform for a pointer at x, y. */
export function ghostTransform(x: number, y: number): string {
  return `translate3d(${x + GHOST_OFFSET.x}px, ${y + GHOST_OFFSET.y}px, 0)`;
}

/**
 * Calls done exactly once: on finish, on cancel, or after a timeout in case the
 * ghost unmounted mid-animation.
 */
function whenDone(animation: Animation | null, ms: number, done: () => void) {
  let called = false;
  const finish = () => {
    if (called) {
      return;
    }

    called = true;
    done();
  };
  if (animation) {
    animation.onfinish = finish;
    animation.oncancel = finish;
  }
  window.setTimeout(finish, ms + 150);
}

function fadeOut(ghost: HTMLElement, done: () => void) {
  whenDone(ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: "forwards" }), 100, done);
}

/** Shrinks the ghost into `to` after a drop on a tab or list. */
export function flyGhost(ghost: HTMLElement, from: GhostPoint, to: GhostPoint, done: () => void) {
  const body = ghost.querySelector<HTMLElement>("[data-ghost-body]");
  if (!body || reducedMotion()) {
    fadeOut(ghost, done);
    return;
  }
  const timing: KeyframeAnimationOptions = {
    duration: FLY_MS,
    easing: "cubic-bezier(.4, 0, .2, 1)",
    fill: "forwards",
  };
  ghost.animate(
    [
      { transform: ghostTransform(from.x, from.y) },
      { transform: `translate3d(${to.x - ICON.x}px, ${to.y - ICON.y}px, 0)` },
    ],
    timing,
  );
  whenDone(
    body.animate(
      [
        { transform: "scale(1)", opacity: 1 },
        { transform: "scale(.3)", opacity: 0.6, offset: 0.7 },
        { transform: "scale(.15)", opacity: 0 },
      ],
      timing,
    ),
    FLY_MS,
    done,
  );
}

/**
 * Animate the ghost back to where the drag started, with a little overshoot.
 * The ghost fades out on the way. done runs once the animation ends.
 */
export function returnGhost(ghost: HTMLElement, from: GhostPoint, home: GhostPoint, done: () => void) {
  const body = ghost.querySelector<HTMLElement>("[data-ghost-body]");
  if (!body || reducedMotion()) {
    fadeOut(ghost, done);
    return;
  }
  ghost.animate([{ transform: ghostTransform(from.x, from.y) }, { transform: ghostTransform(home.x, home.y) }], {
    duration: BACK_MS,
    easing: "cubic-bezier(.16, 1, .3, 1)",
    fill: "forwards",
  });
  whenDone(
    body.animate(
      [
        { transform: "scale(1)", opacity: 1 },
        { opacity: 0.85, offset: 0.45 },
        {
          transform: "scale(.86)",
          opacity: 0,
        },
      ],
      { duration: BACK_MS, easing: "ease-in", fill: "forwards" },
    ),
    BACK_MS,
    done,
  );
}

interface DragGhostProps {
  /** In list order. The first is the top card. */
  sounds: readonly TransferSound[];

  /**
   * How many sounds the drag holds, when sounds lists only the first few
   * (SoundTransfer.count). Defaults to the length of sounds.
   */
  count?: number;

  /** Source platform, shown in the chip's port route. */
  platform: string;
  status: DropStatus;

  /** The pointer left the window. The window underneath shows its own ghost. */
  outside?: boolean;

  /**
   * The pointer position to render the ghost at. Leave it out when the owner
   * of ghostRef moves the ghost by writing its transform.
   */
  at?: GhostPoint | null;

  /** Animate between positions. Host-reported points arrive sparsely. */
  smooth?: boolean;
  ghostRef?: Ref<HTMLDivElement>;
}

/**
 * The ghost that follows the pointer during a sound drag. It shows the first
 * sounds as a stack of cards, how many there are and what a drop would do.
 */
export function DragGhost({
  sounds,
  count = sounds.length,
  platform,
  status,
  outside = false,
  at = null,
  smooth = false,
  ghostRef,
}: DragGhostProps) {
  const shown = sounds.slice(0, PREVIEW_SOUNDS);
  const cards = shown.map((sound, layer) => ({ sound, layer })).reverse();
  return (
    <div
      ref={ghostRef}
      className={styles.ghost}
      data-accent={accentKind(shown) ?? undefined}
      data-outside={outside || undefined}
      data-smooth={smooth || undefined}
      style={at ? { transform: ghostTransform(at.x, at.y) } : undefined}
      aria-hidden="true"
    >
      <div className={styles.body} data-ghost-body="">
        <div className={styles.stack}>
          {cards.map(({ sound, layer }) => (
            <div key={layer} className={styles.card} data-layer={layer} data-kind={sound.soundType}>
              {layer === 0 && (
                <>
                  <span className={styles.kind}>
                    <KindIcon kind={sound.soundType} />
                  </span>
                  <span className={styles.name}>{sound.name}</span>
                  <span className={styles.number}>{sound.soundId}</span>
                </>
              )}
            </div>
          ))}
          {count > 1 && <span className={styles.count}>{formatCount(count)}</span>}
        </div>
        <StatusChip status={status} platform={platform} />
      </div>
    </div>
  );
}

/** The ghost of a local drag, while one is active. */
export function SoundDragGhost({ drag }: { drag: SoundDrag }) {
  const view = useSyncExternalStore(drag.subscribe, drag.snapshot);

  // While the system draws the drag, the ghost is hidden but stays mounted.
  // It still has to fly back or into the target when the drag ends.
  return (
    view && (
      <div hidden={view.native}>
        <DragGhost
          key={view.key}
          sounds={view.sounds}
          platform={view.platform}
          status={view.status}
          outside={view.outside}
          ghostRef={drag.attach}
        />
      </div>
    )
  );
}

/**
 * The chip under the cards that says what a drop would do. Its width is set
 * from its content so the width can transition when the label changes.
 */
function StatusChip({ status, platform }: { status: DropStatus; platform: string }) {
  const chip = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLSpanElement>(null);
  const key = `${status.kind}/${status.label}`;
  useLayoutEffect(() => {
    if (chip.current && content.current) {
      chip.current.style.width = `${content.current.offsetWidth}px`;
    }
  }, [key]);
  return (
    <div ref={chip} className={styles.chip} data-kind={status.kind}>
      <span key={key} ref={content} className={styles.chipContent}>
        {status.kind === "copy" ? (
          <DuplicateIcon />
        ) : status.kind === "port" ? (
          <span className={styles.route}>
            <span data-platform={platform}>
              <PlatformIcon platform={platform} />
            </span>
            <ArrowRightIcon strokeWidth={1.6} />
            <span data-platform={status.platform}>
              <PlatformIcon platform={status.platform ?? ""} />
            </span>
          </span>
        ) : (
          <TabIcon />
        )}
        <span className={styles.chipLabel}>{status.label}</span>
      </span>
    </div>
  );
}

/**
 * Outline and pill over the active tab's list while it's the drop target
 * (DropHighlight.zone).
 */
export function WorkspaceDropZone() {
  const { zone, accent } = useSyncExternalStore(subscribeDropHighlight, currentDropHighlight);
  if (!zone) {
    return null;
  }

  const { rect } = zone;
  return (
    <div
      className={styles.zone}
      data-port={zone.port || undefined}
      data-accent={accent}
      aria-hidden="true"
      style={{ left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.bottom - rect.top }}
    >
      <span key={zone.id} className={styles.pill}>
        <DropIcon />
        <span className={styles.pillText}>
          Drop to paste into <strong>{zone.title}</strong>
        </span>
        <PlatformBadge platform={zone.platform} />
      </span>
    </div>
  );
}
