import type { PointerEvent as ReactPointerEvent } from "react";
import { isMac } from "../../../../core/common";
import { keysHeight } from "../drawingModel";
import { barAt, nearEnd } from "./gestureModel";
import type { GestureContext } from "./gestureTypes";
import type { NoteGestures } from "./noteGestures";

/**
 * Set the lane's cursor to show what a press would do: grab, resize or draw.
 * gestures.edge gets the note whose end handle is under the pointer.
 */
export function hoverNoteGesture(
  gestures: NoteGestures,
  event: ReactPointerEvent<HTMLElement>,
  context: GestureContext,
) {
  const element = event.currentTarget;
  let cursor = "";
  let edge: number | null = null;
  if (!context.editing.off) {
    const found = context.rowAt(event.clientY);
    if (found?.row.expanded) {
      const strip = Boolean(found.row.strip) && found.y >= keysHeight(found.row);
      const index = strip ? barAt(context, found.row, event.clientX) : context.hit(event.clientX, event.clientY);
      if (index !== null) {
        if (strip || event.altKey) {
          cursor = "ns-resize";
        } else if (nearEnd(context, found.row, index, event.clientX)) {
          cursor = "ew-resize";
          edge = index;
        } else {
          cursor = "grab";
        }
      } else if ((isMac() ? event.metaKey : event.ctrlKey) && !strip) {
        cursor = "copy";
      }
    }
  }
  if (element.style.cursor !== cursor) {
    element.style.cursor = cursor;
  }
  gestures.edge = edge;
}
