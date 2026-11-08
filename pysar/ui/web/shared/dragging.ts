// Sounds dragged out of the window into the Finder, Explorer or a file manager
// (pysar/ui/app/sound_drags.py, gui_lib/platforms/drag_out.py).
import type { SoundDragPoint } from "./pasting";

/** How a system drag out ended (desktop.onSoundDragOutEnd) */
export interface SoundDragOutEnd {
  /** Where, in this page's CSS px. null when the system can't say. */
  point: SoundDragPoint | null;
  /** Another app took the drop. Otherwise the page handles it like its own drop at point. */
  taken: boolean;
}

/** A drop on a folder that waits for the export sheet (desktop.onExportDropped) */
export interface ExportDrop {
  archiveId: string;
  soundIds: number[];
  /** Absolute path of the folder the sounds were dropped in */
  folder: string;
  /** For desktop.finishExportDrop */
  token: string;
}
