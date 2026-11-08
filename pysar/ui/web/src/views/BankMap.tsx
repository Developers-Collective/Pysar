import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent } from "react";
import type { BankProgram, BankWave } from "../../shared/banks";
import { useFileDrop } from "../dropping/fileDrops";
import { keyEdgeSnaps, snapTo, velocityEdgeSnaps } from "./bankEdits";
import { formatPan, keyAt, keyEdge, keyRegions, keySpan, KEYS, MAX_VELOCITY, nearestEdge, nextRegion, noteName, playedText, regionUnused,
  splitsVelocities, usageLevel, velocitySpan, waveDrop, waveLabel, type ProgramUsage, type WaveDrop } from "./banksModel";
import styles from "./BanksView.module.css";

// A program's regions, picked to change them in the inspector (BankInspector.tsx). The map
// draws them as blocks over the keys they play, by velocity from soft at the bottom to loud at
// the top when the program splits by it. The list has a row per region, which suits drum sets
// with one key each, like SoundMaker's percussion list.
//
// Editable, a block's sides drag its key range and its top and bottom its velocities. Edges snap
// to their neighbours unless Alt is held. The page shows each step (onResize) and sends the
// result as one edit when the drag ends (onResized). Esc cancels it. A double click on keys
// nothing plays adds a region there. Delete removes the picked regions.
//
// Arrow keys move between regions and pick them, Shift adds to the pick and Space plays the
// focused one. With usage the map shades the keys and velocities the bank's sequences play,
// and regions nothing plays get a dashed border.

/** How a click picks: alone, ⌘/Ctrl toggles, Shift picks a range */
export interface Picking { toggle: boolean; range: boolean }
export const picking = (event: ReactMouseEvent) => ({ toggle: event.metaKey || event.ctrlKey, range: event.shiftKey });

/** What a drag moves: a key region's side (index into keyRegions) or a region's velocity edge */
export type Resizing = { kind: "key"; keyRegion: number; edge: "low" | "high"; value: number }
  | { kind: "velocity"; region: number; edge: "low" | "high"; value: number };

export interface MapEditing {
  onResize(resizing: Resizing): void;
  /** The drag ended. cancel drops its steps. */
  onResized(cancel: boolean): void;
  onAdd(key: number): void;
  onRemove(): void;
}

const SHORT = 44;
const TALL = 112;
// How close in px an edge comes to a neighbour before it snaps, and how near the view's sides a
// drag scrolls the keys
const SNAP_PX = 6;
const SCROLL_PX = 24;
// Labels get the key range too once a block is this wide and tall
const WIDE = 96;
const ROOMY = 30;

type ArrowKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End";
const ARROWS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** The region Tab focuses in a list or map: the focused one, else the first picked or the first */
function tabRegion(program: BankProgram, focused: number | null, picked: readonly number[]): number {
  if (focused !== null && program.regions[focused]) return focused;
  return picked.find(index => program.regions[index]) ?? 0;
}

/** Focuses region index of container and scrolls it into view */
function focusRegion(container: HTMLElement | null, index: number) {
  const element = container?.querySelector<HTMLElement>(`[data-region="${index}"]`);
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** A region's tooltip line about how the bank's sequences play it */
function usedText(usage: ProgramUsage | null, index: number): string {
  const notes = usage?.regionNotes[index] ?? 0;
  if (notes) return ` · ${playedText(notes, usage!.sounds)}`;
  return regionUnused(usage, index) ? " · never played" : "";
}

/** Keys both shapes take: arrows, Space to play and Delete. A list moves up and down its rows. */
function takeRegionKeys(event: ReactKeyboardEvent, program: BankProgram, focused: number, onPick: (index: number, how: Picking) => void,
  container: HTMLElement | null, { onPlay, onRemove, picked, list = false }: {
    onPlay?: (index: number | null) => void; onRemove?: () => void; picked: readonly number[]; list?: boolean;
  }) {
  if ((event.key === "Delete" || event.key === "Backspace") && onRemove && picked.length) { event.preventDefault(); onRemove(); return; }
  if (event.key === " ") {
    event.preventDefault();
    if (!event.repeat) onPlay?.(focused);
    return;
  }
  if (!ARROWS.has(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
  if (list && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return;
  const next = list && (event.key === "ArrowUp" || event.key === "ArrowDown")
    ? Math.max(0, Math.min(program.regions.length - 1, focused + (event.key === "ArrowUp" ? -1 : 1)))
    : nextRegion(program, focused, event.key as ArrowKey);
  if (next < 0) return;
  event.preventDefault();
  focusRegion(container, next);
  onPick(next, { toggle: false, range: event.shiftKey });
}

export function BankMap({ program, waves, picked, onPick, editing, white, drop, usage, onPlay }: {
  program: BankProgram; waves: ReadonlyMap<number, BankWave>; picked: readonly number[]; onPick(index: number, how: Picking): void;
  /** Absent while the bank can't be changed */
  editing?: MapEditing;
  /** White key width in px, from the keys below */
  white: number;
  /** Where dragged WAV files would go */
  drop: WaveDrop | null;
  usage: ProgramUsage | null;
  /** Plays region index while Space holds it, null when let go */
  onPlay?(index: number | null): void;
}) {
  const map = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState<number | null>(null);
  // The region whose edge is dragged, labeled with its range. tall keeps the velocity layout
  // and its edges while the drag leaves no region split by velocity.
  const [dragging, setDragging] = useState<{ index: number; tall: boolean } | null>(null);
  const velocities = splitsVelocities(program) || Boolean(dragging?.tall);
  const height = velocities ? TALL : SHORT;
  // Neighbouring key regions alternate shades, like on the keys
  const ranges = keyRegions(program);
  const keyRegionOf = (keys: readonly [number, number]) => ranges.findIndex(each => each.keys[0] === keys[0] && each.keys[1] === keys[1]);
  const tab = tabRegion(program, focused, picked);
  // Average key width, to turn px into keys
  const keyWidth = white * keyEdge(KEYS, 1) / KEYS;
  // Cancels the drag in progress if the map goes away during it
  const ending = useRef<((cancel: boolean) => void) | null>(null);
  useEffect(() => () => ending.current?.(true), []);

  /** Follows the pointer from an edge until it's let go, or Esc cancels.

      The window listens, not the edge. The edge can be redrawn or removed during the drag. */
  function drag(event: ReactPointerEvent, index: number, step: (x: number, y: number, snap: boolean) => Resizing) {
    if (!editing || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    ending.current?.(true);
    const target = event.currentTarget as HTMLElement;
    const pointer = event.pointerId;
    target.setPointerCapture(pointer);
    const scroller = map.current?.closest<HTMLElement>("[data-keys-scroll]");
    const moved = (move: PointerEvent) => {
      if (move.pointerId !== pointer) return;
      // Near the view's sides the keys scroll along
      const view = scroller?.getBoundingClientRect();
      if (scroller && view) {
        if (move.clientX < view.left + SCROLL_PX) scroller.scrollLeft -= (view.left + SCROLL_PX - move.clientX) / 2;
        else if (move.clientX > view.right - SCROLL_PX) scroller.scrollLeft += (move.clientX - view.right + SCROLL_PX) / 2;
      }
      const box = map.current?.getBoundingClientRect();
      if (box) editing.onResize(step(move.clientX - box.left, move.clientY - box.top, !move.altKey));
    };
    const finish = (cancel: boolean) => {
      if (ending.current !== finish) return;
      ending.current = null;
      window.removeEventListener("pointermove", moved);
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", cancelled);
      window.removeEventListener("keydown", escape, true);
      if (target.isConnected && target.hasPointerCapture(pointer)) target.releasePointerCapture(pointer);
      setDragging(null);
      editing.onResized(cancel);
    };
    const done = (up: PointerEvent) => { if (up.pointerId === pointer) finish(false); };
    const cancelled = (up: PointerEvent) => { if (up.pointerId === pointer) finish(true); };
    const escape = (down: KeyboardEvent) => {
      if (down.key !== "Escape") return;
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
  const velocityTolerance = SNAP_PX / height * (MAX_VELOCITY + 1);

  return <div ref={map} className={styles.map} style={{ height }} role="listbox" aria-label="Regions" aria-multiselectable="true"
    data-map="" data-editable={editing ? "" : undefined}
    onDoubleClick={event => {
      if (!editing || event.target !== event.currentTarget) return;
      editing.onAdd(keyAt(event.clientX - event.currentTarget.getBoundingClientRect().left, white));
    }}
    onKeyDown={event => takeRegionKeys(event, program, focused ?? tab, onPick, map.current, { onPlay, onRemove: editing?.onRemove, picked })}
    onKeyUp={event => { if (event.key === " ") { event.preventDefault(); onPlay?.(null); } }}>
    {velocities && usage && [...usage.keys.values()].map(use => {
      const left = keyEdge(use.key, white);
      return <i key={use.key} className={styles.used} aria-hidden="true" style={{
        left, width: keyEdge(use.key + 1, white) - left, opacity: usageLevel(use.notes, usage.most),
        top: (1 - (use.velocities[1] + 1) / (MAX_VELOCITY + 1)) * height,
        height: (use.velocities[1] - use.velocities[0] + 1) / (MAX_VELOCITY + 1) * height,
      }} />;
    })}
    {program.regions.map((region, index) => {
      const left = keyEdge(region.keys[0], white);
      const width = keyEdge(region.keys[1] + 1, white) - left;
      const top = (1 - (region.velocities[1] + 1) / (MAX_VELOCITY + 1)) * height;
      const tall = (region.velocities[1] - region.velocities[0] + 1) / (MAX_VELOCITY + 1) * height;
      const wave = waveLabel(waves.get(region.wave), region.wave);
      const vel = velocitySpan(region.velocities);
      const selected = picked.includes(index);
      const keyRegion = keyRegionOf(region.keys);
      const wide = width >= WIDE;
      const span = `${keySpan(region.keys)}${vel ? ` · ${vel}` : ""}`;
      // Start of a drag: the program as it was, for the edges to snap to
      const start = program;
      return <button key={index} type="button" role="option" aria-selected={selected} className={styles.zone} data-region={index}
        data-shade={keyRegion % 2} data-narrow={width < 40 || undefined} data-unused={regionUnused(usage, index) || undefined}
        data-drop={drop?.kind === "regions" && drop.regions.includes(index) || undefined} data-dragging={dragging?.index === index || undefined}
        tabIndex={index === tab ? 0 : -1} style={{ left, width, top, height: tall } as CSSProperties}
        title={`${keySpan(region.keys)}${vel ? ` · velocity ${vel}` : ""} · ${wave} · root ${noteName(region.rootKey)}${usedText(usage, index)}`}
        onFocus={() => setFocused(index)} onBlur={() => onPlay?.(null)}
        onClick={event => {
          // The click that ends a drag lands on the edge
          if ((event.target as HTMLElement).dataset.edge) return;
          onPick(index, picking(event));
        }}>
        <span>{dragging?.index === index ? span : wide ? wave : wave.replace(/^.* (#\d+)$/, "$1")}</span>
        {wide && tall >= ROOMY && dragging?.index !== index && <span className={styles.zoneKeys}>{span}</span>}
        {editing && selected && <>
          <i className={styles.edge} data-edge="left" aria-hidden="true"
            onPointerDown={event => drag(event, index, (x, _, snap) => {
              const value = nearestEdge(x, white);
              return { kind: "key", keyRegion, edge: "low", value: snap ? snapTo(value, keyEdgeSnaps(start, keyRegion, "low"), keyTolerance) : value };
            })} />
          <i className={styles.edge} data-edge="right" aria-hidden="true"
            onPointerDown={event => drag(event, index, (x, _, snap) => {
              const value = nearestEdge(x, white) - 1;
              return { kind: "key", keyRegion, edge: "high", value: snap ? snapTo(value, keyEdgeSnaps(start, keyRegion, "high"), keyTolerance) : value };
            })} />
          {velocities && <>
            <i className={styles.edge} data-edge="top" aria-hidden="true"
              onPointerDown={event => drag(event, index, (_, y, snap) => {
                const value = velocityAt(y) - 1;
                return { kind: "velocity", region: index, edge: "high", value: snap ? snapTo(value, velocityEdgeSnaps(start, index, "high"), velocityTolerance) : value };
              })} />
            <i className={styles.edge} data-edge="bottom" aria-hidden="true"
              onPointerDown={event => drag(event, index, (_, y, snap) => {
                const value = velocityAt(y);
                return { kind: "velocity", region: index, edge: "low", value: snap ? snapTo(value, velocityEdgeSnaps(start, index, "low"), velocityTolerance) : value };
              })} />
          </>}
        </>}
      </button>;
    })}
  </div>;
}

export function BankRegionList({ program, waves, picked, onPick, onRemove, usage, onPlay, onDropWaves }: {
  program: BankProgram; waves: ReadonlyMap<number, BankWave>; picked: readonly number[]; onPick(index: number, how: Picking): void;
  /** Removes the picked regions on Delete. Absent while the bank can't be changed. */
  onRemove?: () => void;
  usage: ProgramUsage | null;
  onPlay?(index: number | null): void;
  /** Takes WAV files dropped on a row, or past the rows for new keys. Absent while the bank can't be changed. */
  onDropWaves?(paths: string[], drop: WaveDrop): void;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const velocities = splitsVelocities(program);
  const tab = tabRegion(program, focused, picked);
  const dropAt = (x: number, y: number): WaveDrop | null => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-region]");
    if (row && list.current?.contains(row)) return waveDrop(program, { region: Number(row.dataset.region) }, picked);
    const high = Math.max(...program.regions.map(region => region.keys[1]));
    return high < KEYS - 1 ? { kind: "kit", key: high + 1 } : null;
  };
  const drop = useFileDrop<HTMLDivElement>((paths, point) => {
    const target = dropAt(point.x, point.y);
    if (target) onDropWaves?.(paths, target);
  }, { extensions: [".wav"], disabled: !onDropWaves });
  const target = drop.over && drop.certain && drop.point ? dropAt(drop.point.x, drop.point.y) : null;
  const dropRef = drop.ref;
  const listRef = useCallback((element: HTMLDivElement | null) => {
    list.current = element;
    dropRef(element);
  }, [dropRef]);
  return <div ref={listRef} className={styles.regionList} role="listbox" aria-label="Regions"
    aria-multiselectable="true" data-drop={drop.over || undefined} data-drop-end={target?.kind === "kit" || undefined}
    onKeyDown={event => takeRegionKeys(event, program, focused ?? tab, onPick, list.current, { onPlay, onRemove, picked, list: true })}
    onKeyUp={event => { if (event.key === " ") { event.preventDefault(); onPlay?.(null); } }}>
    {program.regions.map((region, index) => {
      const vel = velocitySpan(region.velocities);
      const pan = formatPan(region.pan);
      return <button key={index} type="button" role="option" aria-selected={picked.includes(index)} className={styles.regionRow}
        data-region={index} tabIndex={index === tab ? 0 : -1} data-unused={regionUnused(usage, index) || undefined}
        data-drop={target?.kind === "regions" && target.regions.includes(index) || undefined}
        onFocus={() => setFocused(index)} onBlur={() => onPlay?.(null)} onClick={event => onPick(index, picking(event))}>
        <span className={styles.regionKeys}>{keySpan(region.keys)}</span>
        {velocities && <span className={styles.regionVelocities}>{vel ?? "all"}</span>}
        <span className={styles.wave} data-kind={waves.get(region.wave)?.kind}>{waveLabel(waves.get(region.wave), region.wave)}</span>
        <span className={styles.regionMeta}>root {noteName(region.rootKey)}{pan ? ` · ${pan}` : ""}{region.ignoresNoteOff ? " · plays out" : ""}{usedText(usage, index)}</span>
      </button>;
    })}
  </div>;
}
