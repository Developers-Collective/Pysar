import type { SoundRow } from "./soundList";

/**
 * A tab's view state transferred to its destination window. The host forwards
 * the state and adds dropX.
 */
export interface TabHandoff {
  query: string;
  types: number;

  /** Name of the tab's active view, validated by the receiving page. */
  tabView?: string;
  inspected: SoundRow | null;
  sequence: SoundRow | null;
  forwardSequence: SoundRow | null;

  /** The sound list's scroll position and selected row. */
  view?: SoundListHandoff;

  /**
   * Sequence editor drafts by sound ID. Editor state that can be rebuilt from
   * the text is omitted.
   */
  drafts?: [number, Record<string, unknown>][];

  /**
   * Drop position along this window's tab strip, in CSS pixels from the page's
   * left edge.
   */
  dropX?: number;
}

/**
 * Where a tab dragged off the strip was dropped, in CSS pixels from the source
 * page's top left. Values can lie outside the page.
 */
export interface TabDrop {
  /** Pointer position at the drop. */
  x: number;
  y: number;

  /**
   * A new window's top left, placing its tab under the pointer where it was
   * held.
   */
  windowX: number;
  windowY: number;

  /**
   * The tab strip's vertical extent, the same in every window. A drop within
   * it over another window joins its tabs.
   */
  stripTop: number;
  stripBottom: number;
}

/**
 * moved: joined another window. opened: got a new window. none: stayed, like a
 * window's only tab.
 */
export type TabDetach = "moved" | "opened" | "none";

/** The sound list selection and scroll position transferred with a tab. */
export interface SoundListHandoff {
  query: string;
  types?: number;
  scrollTop: number;
  selected: number | null;
  total?: number;
}
