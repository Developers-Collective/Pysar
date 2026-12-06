import { useLayoutEffect, useRef, useState } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { useSettings } from "../../core/settings/settings";
import { ID_CELL_PADDING } from "./listViewModel";

const PLAY_WIDTH = 44;
const TRACKS_WIDTH = 92;
const TYPE_WIDTH = 88;

/**
 * Return the column widths in px: play, ID, name, tracks when shown, and
 * type. The name column takes the room that the other columns leave.
 */
function fitSoundColumns(available: number, idWidth: number, tracks: boolean): number[] {
  const fixed = tracks ? [TRACKS_WIDTH, TYPE_WIDTH] : [TYPE_WIDTH];
  const name = Math.max(0, available - PLAY_WIDTH - idWidth - fixed.reduce((sum, width) => sum + width, 0));

  return [PLAY_WIDTH, idWidth, name, ...fixed];
}

/**
 * Fit the list's column widths to its viewport. The ID column is as wide as
 * the archive's longest ID, measured from idMeasure.
 */
export function useListColumns(archive: ArchiveDocument) {
  const idDigits = Math.max(2, String(Math.max(0, archive.summary.sound_count - 1)).length);
  const idMeasure = useRef<HTMLSpanElement>(null);
  const [idWidth, setIdWidth] = useState(() => idDigits * 8 + ID_CELL_PADDING);

  useLayoutEffect(() => {
    const width = idMeasure.current?.getBoundingClientRect().width;
    if (width) {
      setIdWidth(Math.ceil(width) + ID_CELL_PADDING);
    }
  }, [idDigits]);

  const { tracksColumn } = useSettings();
  const viewport = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState(() => fitSoundColumns(0, idWidth, tracksColumn));

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) {
      return;
    }

    const measure = (): void => {
      if (element.clientWidth) {
        setWidths(fitSoundColumns(element.clientWidth, idWidth, tracksColumn));
      }
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [idWidth, tracksColumn]);

  return { viewport, widths, idDigits, idMeasure, tracksColumn };
}

/** The list's column widths and the elements that measure them. */
export type ListColumns = ReturnType<typeof useListColumns>;
