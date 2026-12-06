// The paste sheet's draggable card stack. Dropping it on the DropWell pastes,
// like dragging an app onto Applications in a DMG. Dropped elsewhere it springs
// back. The stack captures the pointer so fast moves can't outrun it.

import { type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject, useRef, useState } from "react";
import { breakable } from "../../ui/details/InspectorParts";
import { KindIcon, PlatformIcon } from "../../ui/icons";
import { cardNameSize, cardTitle, moreCards } from "./pasteWords";
import styles from "./SoundStack.module.css";
import { dragPlace, fanOf, type Point, type Proximity } from "./stackMagnet";

// The stack draws this many cards. The other sounds show as a "+N" chip.
const SHOWN = 3;

/**
 * One sound of the stack.
 *
 * becomes is the type the sound is pasted as, like "STRM". The card shows
 * that type when it differs from soundType.
 */
export interface StackSound {
  name: string;
  soundType: string;
  becomes?: string | null;
}

interface SoundStackProps {
  sounds: readonly StackSound[];

  /**
   * The platform the sounds come from, like "Wii". Each card shows its icon
   * in the corner. Null while the platform is unknown.
   */
  platform: string | null;
  stackRef: RefObject<HTMLDivElement | null>;

  /** The well's tile. It attracts the stack and accepts the drop. */
  well: RefObject<HTMLElement | null>;
  draggable: boolean;

  /** Whether the stack leans toward the well to hint where to drag it. */
  hint: boolean;

  /** Draw the stack faded. The sheet sets this when no sound is chosen. */
  quiet?: boolean;

  /**
   * The offset in px from the stack's center to the well's center. The sheet
   * sets it when the paste starts, and the cards fly that far. Null until
   * then.
   */
  flight: Point | null;
  onProximity(proximity: Proximity): void;

  /**
   * Called when the stack is dropped on the well. Return false to make the
   * stack spring back.
   */
  onDrop(): boolean;
}

interface Drag {
  pointer: number;
  from: Point;

  /**
   * The stack's translate when the button went down. The translate is
   * nonzero if the stack was still springing back.
   */
  base: Point;

  /** The stack's translate now, after the magnet's pull. */
  offset: Point;
  proximity: Proximity;
}

const middle = (rect: DOMRect): Point => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });

/** The element's computed translate, including mid-transition. */
function translated(element: HTMLElement): Point {
  const [x = "0", y = "0"] = getComputedStyle(element).translate.split(" ");
  return { x: Number.parseFloat(x) || 0, y: Number.parseFloat(y) || 0 };
}

/** Show the sounds to paste as a stack of cards that can be dragged. */
export function SoundStack({
  sounds,
  platform,
  stackRef,
  well,
  draggable,
  hint,
  quiet = false,
  flight,
  onProximity,
  onDrop,
}: SoundStackProps) {
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const [proximity, setProximity] = useState<Proximity>("far");
  const shown = sounds.slice(0, SHOWN);
  const fan = fanOf(shown.length);
  const more = sounds.length - shown.length;

  function near(next: Proximity) {
    setProximity(next);
    onProximity(next);
  }

  // Position goes straight to the style, not React state. The sheet only
  // re-renders when proximity changes.
  function place(offset: Point | null, transition: boolean) {
    const element = stackRef.current;
    if (!element) {
      return;
    }

    // Set transition and translate in the same frame so the release springs
    // back from where the stack is.
    element.style.transition = transition ? "" : "none";
    element.style.translate = offset ? `${offset.x}px ${offset.y}px` : "";
  }

  function down(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggable || flight || drag.current || event.button !== 0 || !well.current) {
      return;
    }

    const element = event.currentTarget;
    const base = translated(element);

    // Keep focus on the primary button so Return still pastes.
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      from: { x: event.clientX, y: event.clientY },
      base,
      offset: base,
      proximity: "far",
    };
    place(base, false);
    setDragging(true);
  }

  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    const target = well.current?.getBoundingClientRect();
    if (!current || event.pointerId !== current.pointer || !target) {
      return;
    }

    // Measure the stack and the well on every move. The sheet can resize
    // mid-drag (a track panel opening) and shift both under the pointer.
    const at = middle(event.currentTarget.getBoundingClientRect());
    const start = { x: at.x - current.offset.x, y: at.y - current.offset.y };
    const offset = {
      x: current.base.x + event.clientX - current.from.x,
      y: current.base.y + event.clientY - current.from.y,
    };
    const placed = dragPlace(start, offset, middle(target));
    current.offset = placed.offset;
    place(placed.offset, false);
    if (placed.proximity !== current.proximity) {
      current.proximity = placed.proximity;
      near(placed.proximity);
    }
  }

  function up(event: ReactPointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current || event.pointerId !== current.pointer) {
      return;
    }

    drag.current = null;
    setDragging(false);

    // Dropped on the well: stay put and let the cards fly in from here.
    if (event.type === "pointerup" && current.proximity === "over" && onDrop()) {
      return;
    }

    place(null, true);
    near("far");
  }

  const label =
    "" +
    (sounds.length === 1 ? "1 sound" : `${sounds.length} sounds`) +
    ": " +
    sounds
      .slice(0, 5)
      .map(sound => sound.name)
      .join(", ") +
    (sounds.length > 5 ? ", …" : "");
  return (
    <div
      ref={stackRef}
      className={styles.stack}
      role="img"
      aria-label={label}
      data-draggable={(draggable && !flight) || undefined}
      data-dragging={dragging || undefined}
      data-proximity={proximity}
      data-hint={(hint && !dragging && !flight) || undefined}
      data-flying={flight ? "" : undefined}
      data-quiet={quiet || undefined}
      style={flight ? ({ "--fly-x": `${flight.x}px`, "--fly-y": `${flight.y}px` } as CSSProperties) : undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
    >
      <div className={styles.bob}>
        {shown.map((sound, index) => {
          const card = fan[index] ?? { rotate: 0, x: 0, y: 0 };
          const size = cardNameSize(sound.name);
          const becomes = sound.becomes && sound.becomes !== sound.soundType ? sound.becomes : null;
          return (
            <div
              key={index}
              className={styles.card}
              data-kind={sound.soundType}
              data-long={size < 9 || undefined}
              title={cardTitle(sound.name, sound.soundType, becomes)}
              style={
                {
                  "--rotate": `${card.rotate}deg`,
                  "--x": `${card.x}px`,
                  "--y": `${card.y}px`,
                  "--order": index,
                  "--name-size": `${size}px`,
                  zIndex: SHOWN - index,
                } as CSSProperties
              }
            >
              {platform && (
                <span className={styles.corner} data-platform={platform}>
                  <PlatformIcon platform={platform} />
                </span>
              )}
              <KindIcon kind={sound.soundType} className={styles.icon} />
              <span className={styles.name}>{breakable(sound.name)}</span>
              <span className={styles.kind}>
                {becomes ? (
                  <>
                    {sound.soundType}
                    <span aria-hidden="true">→</span>
                    {becomes}
                  </>
                ) : (
                  sound.soundType
                )}
              </span>
            </div>
          );
        })}
        {more > 0 && (
          <span
            className={styles.more}
            style={
              {
                "--order": SHOWN,
              } as CSSProperties
            }
          >
            {moreCards(more)}
          </span>
        )}
      </div>
    </div>
  );
}
