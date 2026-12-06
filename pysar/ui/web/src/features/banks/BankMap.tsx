import { type CSSProperties, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import type { BankProgram, BankWave } from "../../../shared/banks";
import { PlusIcon } from "../../ui/icons";
import styles from "./BankKeys.module.css";
import type { RegionChecks } from "./bankChecksModel";
import { keyEdgeSnaps, snapTo, velocityEdgeSnaps } from "./bankEdgeSnaps";
import { keyAt, keyEdge, nearestEdge } from "./bankKeysModel";
import type { MapTarget } from "./bankMapMenu";
import {
  type MapEditing,
  mapHeight,
  type Picking,
  picking,
  type Resizing,
  tabRegion,
  takeRegionKeys,
  usedText,
} from "./bankMapModel";
import { waveLabel } from "./bankRegionWords";
import {
  KEYS,
  keyRegions,
  keySpan,
  MAX_VELOCITY,
  noteName,
  splitsVelocities,
  velocitySpan,
  type WaveDrop,
} from "./banksModel";
import { addRegionHint, regionTitle, zoneSpan } from "./banksWords";
import { type ProgramUsage, regionUnused, usageLevel } from "./bankUsageModel";
import { addedKeys, freeKeys, touchingKey } from "./regionToolsModel";

// An edge snaps to a neighbour's edge within SNAP_PX. A drag within
// SCROLL_PX of the view's sides scrolls the keys.
const SNAP_PX = 6;
const SCROLL_PX = 24;

// Blocks need this width and height in pixels to show a key range label.
const WIDE = 96;
const ROOMY = 30;

// Free keys need this width in px to show their plus button.
const ADD_ROOM = 26;

/**
 * The program's regions as blocks over the keys they play. With editing, the
 * edges of the picked blocks drag to change their key and velocity ranges,
 * and the keys that no region plays show a plus that adds a region on them.
 */
export function BankMap({
  program,
  waves,
  picked,
  onPick,
  editing,
  white,
  drop,
  usage,
  onPlay,
  checks,
  onMenu,
}: {
  program: BankProgram;
  waves: ReadonlyMap<number, BankWave>;
  picked: readonly number[];
  onPick(index: number, how: Picking): void;

  /** Absent while the bank cannot be changed. */
  editing?: MapEditing;

  /** White key width in CSS pixels, matching the keyboard below. */
  white: number;

  /** Proposed destination for dragged audio files. */
  drop: WaveDrop | null;
  usage: ProgramUsage | null;

  /**
   * Called with a region's index when Space goes down on it. Called with null
   * when Space goes up or the region loses focus.
   */
  onPlay?(index: number | null): void;

  /**
   * What's wrong with the regions. The map hatches the gaps and marks the
   * regions.
   */
  checks: RegionChecks | null;

  /** Open the menu for a region or for keys uncovered by any region. */
  onMenu?(target: MapTarget): void;
}) {
  const map = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<number | null>(null);

  // The region whose edge is dragged. Its block shows its range during the
  // drag. tall keeps the map in its velocity layout, even when the drag
  // leaves no region split by velocity.
  const [dragging, setDragging] = useState<{ index: number; tall: boolean } | null>(null);
  const velocities = splitsVelocities(program) || Boolean(dragging?.tall);
  const height = mapHeight(program, velocities);

  // Neighbouring key regions alternate shades, like on the keys.
  const ranges = keyRegions(program);
  const keyRegionOf = (keys: readonly [number, number]) =>
    ranges.findIndex(each => each.keys[0] === keys[0] && each.keys[1] === keys[1]);
  const tab = tabRegion(program, focused, picked);

  // The average key width, used to turn px into keys.
  const keyWidth = (white * keyEdge(KEYS, 1)) / KEYS;

  // Ends the drag in progress. The map cancels the drag when it unmounts
  // during one.
  const ending = useRef<((cancel: boolean) => void) | null>(null);
  useEffect(() => () => ending.current?.(true), []);

  /**
   * Follow the pointer from an edge until the pointer is let go. Esc cancels
   * the drag.
   *
   * The window listens, not the edge. The edge can be redrawn or removed during
   * the drag.
   */
  function drag(event: ReactPointerEvent, index: number, step: (x: number, y: number, snap: boolean) => Resizing) {
    if (!editing || event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    ending.current?.(true);
    const target = event.currentTarget as HTMLElement;
    const pointer = event.pointerId;
    target.setPointerCapture(pointer);
    const scroller = map.current?.closest<HTMLElement>("[data-keys-scroll]");
    const moved = (move: PointerEvent) => {
      if (move.pointerId !== pointer) {
        return;
      }

      // Near the view's sides the keys scroll along.
      const view = scroller?.getBoundingClientRect();
      if (scroller && view) {
        if (move.clientX < view.left + SCROLL_PX) {
          scroller.scrollLeft -= (view.left + SCROLL_PX - move.clientX) / 2;
        } else if (move.clientX > view.right - SCROLL_PX) {
          scroller.scrollLeft += (move.clientX - view.right + SCROLL_PX) / 2;
        }
      }
      const box = map.current?.getBoundingClientRect();
      if (box) {
        editing.onResize(step(move.clientX - box.left, move.clientY - box.top, !move.altKey));
      }
    };
    const finish = (cancel: boolean) => {
      if (ending.current !== finish) {
        return;
      }

      ending.current = null;
      window.removeEventListener("pointermove", moved);
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", cancelled);
      window.removeEventListener("keydown", escape, true);
      if (target.isConnected && target.hasPointerCapture(pointer)) {
        target.releasePointerCapture(pointer);
      }
      setDragging(null);
      editing.onResized(cancel);
    };
    const done = (up: PointerEvent) => {
      if (up.pointerId === pointer) {
        finish(false);
      }
    };
    const cancelled = (up: PointerEvent) => {
      if (up.pointerId === pointer) {
        finish(true);
      }
    };
    const escape = (down: KeyboardEvent) => {
      if (down.key !== "Escape") {
        return;
      }

      down.preventDefault();
      down.stopPropagation();
      finish(true);
    };
    ending.current = finish;
    window.addEventListener("pointermove", moved);
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", cancelled);
    window.addEventListener("keydown", escape, true);
    setDragging({ index, tall: velocities });
  }
  const velocityAt = (y: number) => Math.round((1 - y / height) * (MAX_VELOCITY + 1));
  const keyTolerance = SNAP_PX / keyWidth;
  const velocityTolerance = (SNAP_PX / height) * (MAX_VELOCITY + 1);

  return (
    <div
      ref={map}
      className={styles.map}
      style={{ height }}
      role="listbox"
      aria-label="Regions"
      aria-multiselectable="true"
      data-map=""
      data-editable={editing ? "" : undefined}
      onDoubleClick={event => {
        if (!editing || event.target !== event.currentTarget) {
          return;
        }

        editing.onAdd(keyAt(event.clientX - event.currentTarget.getBoundingClientRect().left, white));
      }}
      onContextMenu={event => {
        if (!onMenu) {
          return;
        }

        event.preventDefault();
        const zone = (event.target as HTMLElement).closest<HTMLElement>("[data-region]");
        const region = zone ? Number(zone.dataset.region) : null;

        const key = keyAt(event.clientX - event.currentTarget.getBoundingClientRect().left, white);
        onMenu({ region, key, x: event.clientX, y: event.clientY });
      }}
      onKeyDown={event =>
        takeRegionKeys(event, program, focused ?? tab, onPick, map.current, {
          onPlay,
          onRemove: editing?.onRemove,
          picked,
        })
      }
      onKeyUp={event => {
        if (event.key === " ") {
          event.preventDefault();
          onPlay?.(null);
        }
      }}
    >
      {velocities &&
        usage &&
        [...usage.keys.values()].map(use => {
          const left = keyEdge(use.key, white);
          return (
            <i
              key={use.key}
              className={styles.used}
              aria-hidden="true"
              style={{
                left,
                width: keyEdge(use.key + 1, white) - left,
                opacity: usageLevel(use.notes, usage.most),
                top: (1 - (use.velocities[1] + 1) / (MAX_VELOCITY + 1)) * height,
                height: ((use.velocities[1] - use.velocities[0] + 1) / (MAX_VELOCITY + 1)) * height,
              }}
            />
          );
        })}
      {checks?.gaps.map(([low, high]) => {
        const left = keyEdge(low, white);
        return (
          <i
            key={low}
            className={styles.gap}
            aria-hidden="true"
            style={{ left, width: keyEdge(high + 1, white) - left }}
          />
        );
      })}
      {editing &&
        freeKeys(program).map(keys => {
          const left = keyEdge(keys[0], white);
          const width = keyEdge(keys[1] + 1, white) - left;
          if (width < ADD_ROOM) {
            return null;
          }

          const key = touchingKey(keys);
          const hint = addRegionHint(keySpan(addedKeys(program, { free: key })));

          // Free keys below or above all regions can be wider than the view.
          // Their plus keeps to the end that touches a region.
          const end = keys[0] === 0 ? "low" : keys[1] === KEYS - 1 ? "high" : undefined;

          return (
            <span key={keys[0]} className={styles.free} data-end={end} style={{ left, width }}>
              <button
                type="button"
                className={styles.add}
                tabIndex={-1}
                aria-label={hint}
                title={hint}
                onClick={() => editing.onAdd(key)}
              >
                <PlusIcon />
              </button>
            </span>
          );
        })}
      {program.regions.map((region, index) => {
        const left = keyEdge(region.keys[0], white);
        const width = keyEdge(region.keys[1] + 1, white) - left;
        const top = (1 - (region.velocities[1] + 1) / (MAX_VELOCITY + 1)) * height;
        const tall = ((region.velocities[1] - region.velocities[0] + 1) / (MAX_VELOCITY + 1)) * height;
        const wave = waveLabel(waves.get(region.wave), region.wave);
        const vel = velocitySpan(region.velocities);
        const selected = picked.includes(index);
        const keyRegion = keyRegionOf(region.keys);
        const wide = width >= WIDE;
        const span = zoneSpan(keySpan(region.keys), vel);

        // A drag starts here. Keep the program as it was for the edges to
        // snap to.
        const start = program;
        return (
          <button
            key={index}
            type="button"
            role="option"
            aria-selected={selected}
            className={styles.zone}
            data-region={index}
            data-shade={keyRegion % 2}
            data-narrow={width < 40 || undefined}
            data-unused={regionUnused(usage, index) || undefined}
            data-problem={checks?.overlapping.includes(index) || checks?.missingWave.includes(index) || undefined}
            data-drop={(drop?.kind === "regions" && drop.regions.includes(index)) || undefined}
            data-dragging={dragging?.index === index || undefined}
            tabIndex={index === tab ? 0 : -1}
            style={{ left, width, top, height: tall } as CSSProperties}
            title={regionTitle(keySpan(region.keys), vel, wave, noteName(region.rootKey), usedText(usage, index))}
            onFocus={() => setFocused(index)}
            onBlur={() => onPlay?.(null)}
            onClick={event => {
              // The click that ends a drag lands on the edge.
              if ((event.target as HTMLElement).dataset.edge) {
                return;
              }

              onPick(index, picking(event));
            }}
          >
            <span>{dragging?.index === index ? span : wide ? wave : wave.replace(/^.* (#\d+)$/, "$1")}</span>
            {wide && tall >= ROOMY && dragging?.index !== index && <span className={styles.zoneKeys}>{span}</span>}
            {editing && selected && (
              <>
                <i
                  className={styles.edge}
                  data-edge="left"
                  aria-hidden="true"
                  onPointerDown={event =>
                    drag(event, index, (x, _, snap) => {
                      const value = nearestEdge(x, white);
                      return {
                        kind: "key",
                        keyRegion,
                        edge: "low",
                        value: snap ? snapTo(value, keyEdgeSnaps(start, keyRegion, "low"), keyTolerance) : value,
                      };
                    })
                  }
                />
                <i
                  className={styles.edge}
                  data-edge="right"
                  aria-hidden="true"
                  onPointerDown={event =>
                    drag(event, index, (x, _, snap) => {
                      const value = nearestEdge(x, white) - 1;
                      return {
                        kind: "key",
                        keyRegion,
                        edge: "high",
                        value: snap ? snapTo(value, keyEdgeSnaps(start, keyRegion, "high"), keyTolerance) : value,
                      };
                    })
                  }
                />
                {velocities && (
                  <>
                    <i
                      className={styles.edge}
                      data-edge="top"
                      aria-hidden="true"
                      onPointerDown={event =>
                        drag(event, index, (_, y, snap) => {
                          const value = velocityAt(y) - 1;
                          return {
                            kind: "velocity",
                            region: index,
                            edge: "high",
                            value: snap
                              ? snapTo(value, velocityEdgeSnaps(start, index, "high"), velocityTolerance)
                              : value,
                          };
                        })
                      }
                    />
                    <i
                      className={styles.edge}
                      data-edge="bottom"
                      aria-hidden="true"
                      onPointerDown={event =>
                        drag(event, index, (_, y, snap) => {
                          const value = velocityAt(y);
                          return {
                            kind: "velocity",
                            region: index,
                            edge: "low",
                            value: snap
                              ? snapTo(value, velocityEdgeSnaps(start, index, "low"), velocityTolerance)
                              : value,
                          };
                        })
                      }
                    />
                  </>
                )}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
