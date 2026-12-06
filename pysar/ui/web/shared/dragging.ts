import type { SoundDragPoint } from "./pasting";

/** How a system drag out of the window ended. */
export interface SoundDragOutEnd {
  /** Drop position in page CSS pixels, or null if unavailable. */
  point: SoundDragPoint | null;

  /**
   * Another app took the drop. Otherwise the page handles it like its own drop
   * at point.
   */
  taken: boolean;
}

/** A folder drop waiting for export options from the page. */
export interface ExportDrop {
  archiveId: string;
  soundIds: number[];

  /** Absolute path of the folder the sounds were dropped in. */
  folder: string;

  /** Identifies this drop when completing the export. */
  token: string;
}
