import { useLayoutEffect, useRef, useState } from "react";

export type SidebarSide = "left" | "right";

const MIN_WIDTH = 160;
const MAX_WIDTH = 480;
const WORKSPACE_WIDTH = 240;
const WORKSPACE_GUTTERS = 16;
// Workspace room the inspector leaves at its default width, enough for sound names. Smaller
// windows get a narrower inspector. Dragging can shrink the workspace to its minimum.
const ROOMY_WORKSPACE = 460;
// The sequence editor's score and code need more
const ROOMY_EDITOR = 640;
const DEFAULT_LEFT = 256;
const clamp = (value: number, max: number) => Math.max(MIN_WIDTH, Math.min(value, max));

/** User-set widths for the window's lifetime. right is null until resized. null means the default width. */
interface Preferred { left: number; right: number | null }

/** An externally stored left width, like the saved sidebar layout (src/sidebar/useSidebarLayout.ts) */
export interface KeptWidth { width: number; onChange(width: number): void }

export function useSidebarWidths(leftOpen: boolean, rightOpen: boolean, editor = false, kept?: KeptWidth) {
  const container = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(window.innerWidth);
  const [own, setPreferred] = useState<Preferred>({ left: DEFAULT_LEFT, right: null });
  const preferred: Preferred = kept ? { ...own, left: kept.width } : own;

  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setContainerWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const budget = Math.max(MIN_WIDTH * 2, containerWidth - WORKSPACE_WIDTH - WORKSPACE_GUTTERS);
  const left = clamp(preferred.left, Math.min(MAX_WIDTH, budget));
  const widths = {
    left,
    right: clamp(preferred.right ?? containerWidth - (editor ? ROOMY_EDITOR : ROOMY_WORKSPACE) - (leftOpen ? left : 0), Math.min(MAX_WIDTH, budget)),
  };

  // Scale both down to fit when the window shrinks or the other panel opens. The preferred
  // widths stay, and each panel keeps its minimum.
  if (leftOpen && rightOpen && widths.left + widths.right > budget) {
    const extra = widths.left + widths.right - MIN_WIDTH * 2;
    const available = budget - MIN_WIDTH * 2;
    widths.left = MIN_WIDTH + (widths.left - MIN_WIDTH) / extra * available;
    widths.right = budget - widths.left;
  }

  const max = {
    left: Math.min(MAX_WIDTH, budget - (rightOpen ? widths.right : 0)),
    right: Math.min(MAX_WIDTH, budget - (leftOpen ? widths.left : 0)),
  };

  /** Sets a sidebar's width. null resets it to the default. */
  function resize(side: SidebarSide, width: number | null) {
    // A user resize holds the other visible panel steady
    const held = {
      left: leftOpen ? widths.left : preferred.left,
      right: rightOpen ? widths.right : preferred.right,
    };
    const next = side === "left" ? { ...held, left: clamp(width ?? DEFAULT_LEFT, max.left) }
      : { ...held, right: width === null ? null : clamp(width, max.right) };
    setPreferred(next);
    if (kept && next.left !== kept.width) kept.onChange(next.left);
  }

  return {
    container, widths, min: MIN_WIDTH, max,
    workspaceMin: WORKSPACE_WIDTH + WORKSPACE_GUTTERS,
    resize: (side: SidebarSide, width: number) => resize(side, width),
    reset: (side: SidebarSide) => resize(side, null),
  };
}
