// Constants of the sound drag.
//
// The sound drag moves selected sounds out of the sound list into another
// archive.
//
// Dropping on another tab (or into the list of a tab that spring-loaded open)
// opens the paste sheet (requestPaste). Outside the window the host is told
// where the pointer is (desktop.moveSoundDrag) so the window underneath can
// show its own ghost (IncomingDrag). Dropping there hands the sounds over with
// desktop.dropSounds.
//
// The first move outside also hands the drag to the system (DragOut) for the
// Finder, Explorer or a file manager to take. The host then reports where the
// system drag is and how it ended. The drag carries on from those points as it
// would from the pointer's.
//
// This is a pointer drag like the tab strip's (useTabDrag), not HTML drag and
// drop. Native DnD can't leave the window consistently on every platform. The
// pointer is captured on document.body because list rows unmount as the list
// scrolls, and the whole list unmounts when another tab opens. App owns one
// SoundDrag per window (useSoundDrag). The ghost (SoundDragGhost) is positioned
// by writing its transform once a frame, outside React.

// DRAG_THRESHOLD is how many pixels a press must move before it becomes a drag
// instead of a click.
import { dropStatus } from "./dropTarget";

export const DRAG_THRESHOLD = 4;

export const NOWHERE = dropStatus(null, null, "");

export const outOfWindow = (x: number, y: number) => x < 0 || y < 0 || x >= innerWidth || y >= innerHeight;
