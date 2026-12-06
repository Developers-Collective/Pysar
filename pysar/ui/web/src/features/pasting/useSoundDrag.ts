import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { forgetSelectedSounds } from "../../core/workspace/soundSelection";
import { SoundDrag } from "./SoundDrag";
import type { SoundDragTab } from "./soundDragTypes";

/**
 * The window's SoundDrag. The sound list starts a drag with press(), and
 * SoundDragGhost renders the drag.
 *
 * The hook also forgets the sound selection of each tab that closed or moved
 * to another window.
 */
export function useSoundDrag(
  tabs: readonly SoundDragTab[],
  activeId: string | null,
  select: (id: string) => void,
): SoundDrag {
  const [drag] = useState(() => new SoundDrag());

  // The drag lives across renders. Each render gives it the latest tabs and
  // select.
  useLayoutEffect(() => {
    drag.update(tabs, activeId, select);
  });
  const known = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    const ids = new Set(tabs.map(tab => tab.id));
    for (const id of known.current) {
      if (!ids.has(id)) {
        forgetSelectedSounds(id);
      }
    }
    known.current = [...ids];
  }, [tabs]);
  useEffect(() => () => drag.cancel(), [drag]);
  return drag;
}
