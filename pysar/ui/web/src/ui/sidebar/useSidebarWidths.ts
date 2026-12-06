import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import type { Preferred, RoomyView, SidebarSide, SidebarSizes } from "./sidebarWidthModel";
import { DEFAULT_LEFT, resizedWidths, sidebarSizes } from "./sidebarWidthModel";

/** A navigation width persisted by the caller across window launches. */
export interface KeptWidth {
  width: number;
  onChange(width: number): void;
}

/** Visible widths and controls for resizing either side of the workspace. */
interface SidebarWidths extends SidebarSizes {
  container: RefObject<HTMLDivElement | null>;
  resize(side: SidebarSide, width: number): void;
  reset(side: SidebarSide): void;
}

/** Fit sidebars to their container while retaining the user's preferences. */
export function useSidebarWidths(
  leftOpen: boolean,
  rightOpen: boolean,
  view: RoomyView = null,
  kept?: KeptWidth,
): SidebarWidths {
  const container = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(window.innerWidth);
  const [own, setPreferred] = useState<Preferred>({ left: DEFAULT_LEFT, right: null });

  const preferred: Preferred = kept ? { ...own, left: kept.width } : own;
  const sizes = sidebarSizes(preferred, containerWidth, leftOpen, rightOpen, view);

  // Observe the workspace container because its width can differ from the
  // window. Layout timing applies the fitted widths before paint.
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  function resize(side: SidebarSide, width: number | null): void {
    const next = resizedWidths(preferred, sizes, leftOpen, rightOpen, side, width);
    setPreferred(next);

    if (kept && next.left !== kept.width) {
      kept.onChange(next.left);
    }
  }

  return {
    container,
    ...sizes,
    resize,
    reset: side => resize(side, null),
  };
}
