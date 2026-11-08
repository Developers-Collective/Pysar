import { useLayoutEffect, useRef, useState } from "react";

const PLAY_WIDTH = 44;
// Fits "16 tracks"
const TRACKS_WIDTH = 92;
// Fits "STREAM"
const TYPE_WIDTH = 88;

// Every column but the name is fixed. Name absorbs window and sidebar changes.
function fitSoundColumns(available: number, id: number, tracks: boolean): number[] {
  const fixed = tracks ? [TRACKS_WIDTH, TYPE_WIDTH] : [TYPE_WIDTH];
  const name = Math.max(0, available - PLAY_WIDTH - id - fixed.reduce((sum, width) => sum + width, 0));
  return [PLAY_WIDTH, id, name, ...fixed];
}

/** The sound list's column widths in px: play, ID, name, tracks (if shown) and type.

    No per-row observers. id is the ID column's width, fit to the archive's largest sound ID. */
export function useSoundColumns(id: number, tracks: boolean) {
  const viewport = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState(() => fitSoundColumns(0, id, tracks));
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth) setWidths(fitSoundColumns(element.clientWidth, id, tracks));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, tracks]);
  return { viewport, widths };
}
