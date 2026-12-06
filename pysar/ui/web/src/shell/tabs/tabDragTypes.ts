import type { RefObject } from "react";
import type { TabDrop } from "../../../shared/archives";
import type { TabSlot } from "../../core/workspace/tabOrder";
import type { StripTab } from "../../core/workspace/tabStrip";

/** Viewport coordinates and width in px for a detached tab preview. */
export interface TabGhostPosition {
  x: number;
  y: number;
  width: number;
}

/** Pointer state for a tab press that may become a drag. */
export interface Press {
  id: string;
  index: number;
  pointerId: number;
  element: HTMLElement;

  /** Whether the pointer has moved far enough to start a drag. */
  started: boolean;

  // x and y hold the press position. clientX and clientY track the pointer.
  x: number;
  y: number;
  clientX: number;
  clientY: number;

  // The tab order and slots at drag start. start is the pointer's content x.
  order: string;
  slots: TabSlot[];
  start: number;

  // The tab's current left edge and its drop index.
  left: number;
  to: number;

  // Detach geometry uses viewport coordinates. Grab offsets are within the tab.
  // firstLeft and top align the tab when its new window opens.
  detached: boolean;
  grabX: number;
  grabY: number;
  strip: { top: number; bottom: number };
  firstLeft: number;
  top: number;
}

/** Render state for a tab drag and its detached preview under the pointer. */
export interface Drag {
  id: string;
  from: number;
  to: number;

  /** The held tab's offset in px from its slot. */
  dx: number;

  /**
   * How far in px the other tabs move aside to make room. That is the held
   * tab's width plus the gap.
   */
  size: number;
  detached: boolean;
  ghost: TabGhostPosition | null;

  /** True while the tab moves to another window. The strip hides it. */
  leaving: boolean;
}

/** Tab state and callbacks shared by drag and placement hooks. */
export interface TabDragOptions {
  tabs: readonly StripTab[];

  /** Tab IDs joined by newlines to detect order changes. */
  order: string;
  activeId: string | null;
  windowCount: number;

  /** Whether a tab can leave for a new window or an existing window. */
  canLeave: boolean;
  viewport: RefObject<HTMLDivElement | null>;
  buttons: RefObject<Map<string, HTMLButtonElement>>;

  /** Shared pointer gesture state used to detect an active drag. */
  press: RefObject<Press | null>;
  onSelect(id: string): void;
  onMove(id: string, index: number): void;
  onDetach(id: string, drop?: TabDrop): Promise<boolean>;
  onPlaced(id: string): void;
}
