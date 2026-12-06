// Layout and interaction rules for a program's region map and list. Selected
// regions share editing controls in Details.
//
// The map draws each region as a block over the keys it plays. When the
// program splits by velocity, the blocks stack from soft at the bottom to
// loud at the top. The list has a row per region. The list suits drum sets
// with one key per region, like SoundMaker's percussion list.
//
// In a bank that can be changed, the sides of a block drag its key range. Its
// top and bottom drag its velocities. Edges snap to their neighbours unless
// Alt is held. The page shows each step (onResize) and sends the result as
// one edit when the drag ends (onResized). Esc cancels the drag. Keys that no
// region plays show a plus that adds a region on them, and so does a double
// click on them. Delete removes the picked regions.
//
// Arrow keys move between regions and pick them. Shift picks a range, and
// Space plays the focused region. With usage, the map shades the keys and
// velocities that the bank's sequences play. A region that nothing plays gets
// a dashed border.

import { type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import type { BankDetails, BankProgram, BankRegion } from "../../../shared/banks";
import { moveKeyEdge, moveVelocityEdge, type RegionEdit } from "./bankEdits";
import { nextRegion } from "./bankKeysModel";
import { KEYS, keyRegions } from "./banksModel";
import { NEVER_PLAYED } from "./banksWords";
import { type ProgramUsage, playedText, regionUnused } from "./bankUsageModel";

// Map heights in px: one region over all keys, key splits and drum sets,
// and programs split by velocity.
const SLIM = 34;
const SHORT = 56;
const TALL = 148;

/**
 * The map's height in px. A program split by velocity gets the tall map, and
 * a single region over all keys a slim one. Other programs get a short map.
 *
 * Pass velocities as true for a program split by velocity, and while an edge
 * drag keeps the map in its velocity layout.
 */
export function mapHeight(program: BankProgram, velocities: boolean): number {
  if (velocities) {
    return TALL;
  }

  const only = program.regions.length === 1 ? program.regions[0]! : null;
  return only && only.keys[0] === 0 && only.keys[1] === KEYS - 1 ? SLIM : SHORT;
}

/**
 * Modifier flags for region clicks: toggle (Cmd/Ctrl) adds or removes one
 * region, and range (Shift) selects a contiguous span.
 */
export interface Picking {
  toggle: boolean;
  range: boolean;
}

export const picking = (event: ReactMouseEvent) => ({ toggle: event.metaKey || event.ctrlKey, range: event.shiftKey });

/**
 * What a drag moves, and where to. "key" moves a side of a key range, given
 * by its index in keyRegions(). "velocity" moves a velocity edge of one
 * region. value is the new key or velocity of the edge.
 */
export type Resizing =
  | {
      kind: "key";
      keyRegion: number;
      edge: "low" | "high";
      value: number;
    }
  | {
      kind: "velocity";
      region: number;
      edge: "low" | "high";
      value: number;
    };

/** The commands that change a program's regions from the map. */
export interface MapEditing {
  onResize(resizing: Resizing): void;

  /**
   * Called when a drag ends. With cancel the drag's steps are dropped.
   * Otherwise they're saved as one edit.
   */
  onResized(cancel: boolean): void;
  onAdd(key: number): void;
  onRemove(): void;
}

export type ArrowKey = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End";

export const ARROWS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/**
 * The index of the region that Tab focuses in the list or the map. That's the
 * focused region if there is one. Otherwise use the first selected region or 0.
 */
export function tabRegion(program: BankProgram, focused: number | null, picked: readonly number[]): number {
  if (focused !== null && program.regions[focused]) {
    return focused;
  }

  return picked.find(index => program.regions[index]) ?? 0;
}

/** Focus the region at index in container and scroll it into view. */
export function focusRegion(container: HTMLElement | null, index: number) {
  const element = container?.querySelector<HTMLElement>(`[data-region="${index}"]`);
  element?.focus({ preventScroll: true });
  element?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * The line of a region's tooltip that tells how the bank's sequences play the
 * region, like "Played 34 times" or "Never played". Return "" when nothing is
 * known.
 */
export function usedText(usage: ProgramUsage | null, index: number): string {
  const notes = usage?.regionNotes[index] ?? 0;
  if (notes) {
    return playedText(notes, usage!.sounds);
  }

  return regionUnused(usage, index) ? NEVER_PLAYED : "";
}

/**
 * Handle the keys that the map and the list share: arrow keys, Home and End,
 * Space to play and Delete. Pass list for the list. Up and down then move by
 * row, and left and right do nothing.
 */
export function takeRegionKeys(
  event: ReactKeyboardEvent,
  program: BankProgram,
  focused: number,
  onPick: (index: number, how: Picking) => void,
  container: HTMLElement | null,
  {
    onPlay,
    onRemove,
    picked,
    list = false,
  }: {
    onPlay?: (index: number | null) => void;
    onRemove?: () => void;
    picked: readonly number[];
    list?: boolean;
  },
) {
  if ((event.key === "Delete" || event.key === "Backspace") && onRemove && picked.length) {
    event.preventDefault();
    onRemove();
    return;
  }
  if (event.key === " ") {
    event.preventDefault();
    if (!event.repeat) {
      onPlay?.(focused);
    }
    return;
  }
  if (!ARROWS.has(event.key) || event.altKey || event.metaKey || event.ctrlKey) {
    return;
  }

  if (list && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    return;
  }

  const next =
    list && (event.key === "ArrowUp" || event.key === "ArrowDown")
      ? Math.max(0, Math.min(program.regions.length - 1, focused + (event.key === "ArrowUp" ? -1 : 1)))
      : nextRegion(program, focused, event.key as ArrowKey);
  if (next < 0) {
    return;
  }

  event.preventDefault();
  focusRegion(container, next);
  onPick(next, { toggle: false, range: event.shiftKey });
}

/** Keys separating key from region's key span, or 0 when key lies inside it. */
export const distance = (region: BankRegion, key: number): number =>
  Math.max(0, region.keys[0] - key, key - region.keys[1]);

/** Find the region in program closest to key. */
export function nearestRegion(program: BankProgram, key: number): BankRegion | undefined {
  return [...program.regions].sort((one, other) => distance(one, key) - distance(other, key))[0];
}

/**
 * Compute updated regions for one drag step on a key or velocity edge.
 *
 * When a dragged key edge touches a neighboring key range, the neighbor's
 * shared boundary moves with it so no gap opens between them.
 */
export function resizeRegionEdge(playing: BankProgram, details: BankDetails, resizing: Resizing): RegionEdit {
  if (resizing.kind === "velocity") {
    return moveVelocityEdge(playing, resizing.region, resizing.edge, resizing.value, details.stores);
  }

  const ranges = keyRegions(playing);
  const own = ranges[resizing.keyRegion]!;
  const beside = resizing.edge === "high" ? ranges[resizing.keyRegion + 1] : ranges[resizing.keyRegion - 1];
  const touching =
    beside && (resizing.edge === "high" ? beside.keys[0] === own.keys[1] + 1 : beside.keys[1] === own.keys[0] - 1);

  const first = moveKeyEdge(playing, resizing.keyRegion, resizing.edge, resizing.value, details.platform);
  if (!touching || "error" in first) {
    return first;
  }

  const moved = keyRegions({ ...playing, regions: first.regions })[resizing.keyRegion]!;
  const follow = resizing.edge === "high" ? moved.keys[1] + 1 : moved.keys[0] - 1;
  const next = moveKeyEdge(
    { ...playing, regions: first.regions },
    resizing.keyRegion + (resizing.edge === "high" ? 1 : -1),
    resizing.edge === "high" ? "low" : "high",
    follow,
    details.platform,
  );

  return "error" in next ? first : { ...next, picked: first.picked };
}
