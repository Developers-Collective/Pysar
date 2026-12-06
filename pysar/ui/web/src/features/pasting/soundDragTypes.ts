import type { SoundDragPoint, SoundTransfer, TransferSound } from "../../../shared/pasting";
import { DragOut } from "../../core/drops/dragOut";
import { type DropAim, type DropStatus } from "./dropTarget";

/**
 * A tab as the drag sees it. family and readOnly decide between copy, port and
 * refusal.
 */
export interface SoundDragTab {
  id: string;
  title: string;
  inner: string | null;
  subtitle?: string | null;
  qualifier?: string | null;
  platform: string;
  family?: string;
  readOnly?: boolean;
}

/** What a press on the sound list drags once it passes DRAG_THRESHOLD. */
export interface SoundDragSource {
  sourceId: string;

  /** The selected sounds in list order, read when the drag starts. */
  sounds(): TransferSound[];

  /** Called when the press is released without dragging. */
  onClick?(): void;
}

/**
 * What the ghost renders. The ghost's position is written to its element
 * directly, not through this view.
 */
export interface SoundDragView {
  key: number;
  sounds: TransferSound[];

  /** Source archive platform. */
  platform: string;
  status: DropStatus;
  outside: boolean;

  /**
   * Whether the system draws the drag (DragOut). The ghost hides until the
   * system drag ends.
   */
  native: boolean;
}

/** A row press that has not yet crossed the drag threshold. */
export interface Press {
  pointerId: number;
  x: number;
  y: number;
  source: SoundDragSource;
}

/** One active pointer drag and its native handoff. */
export interface Drag {
  pointerId: number;
  transfer: SoundTransfer;

  /** The truncated transfer sent with moves (dragPreview). */
  preview: SoundTransfer;
  platform: string;
  family?: string;

  /** Start point the ghost flies back to on cancel. */
  home: SoundDragPoint;
  x: number;
  y: number;
  outside: boolean;

  /** Where a drop would paste now, or null. */
  aim: DropAim | null;

  /**
   * Whether the host has been sent an outside position. The host must then
   * get null when the drag returns or ends.
   */
  told: boolean;

  /** The system drag, set on the first move outside the window. */
  out: DragOut | null;
}
