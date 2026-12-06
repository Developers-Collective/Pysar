// The note overlay that the score draws until the edited code's score
// arrives: changed notes, deleted notes and new ones. Drag previews use the
// overlay, and so do edits that wait for their score. The snap grid lives
// here too.

/**
 * A note as the score draws it. The note starts at tick. at and end are in
 * seconds. line is the line of code that plays the note, or 0 for none.
 */
export interface DrawnNote {
  track: number;
  tick: number;
  at: number;
  end: number;
  key: number;
  velocity: number;
  line: number;
}

/** Temporary note changes drawn before the score is rebuilt. */
export interface NoteOverlay {
  /** Changed score notes, by index. */
  notes: Map<number, DrawnNote>;

  /** Deleted score notes. */
  hidden: Set<number>;

  /** New notes. A note that plays more than once has an entry per play. */
  added: DrawnNote[];

  /**
   * When the overlay was made, in performance.now() ms. The settle animation
   * starts then.
   */
  at: number;

  /** The dropped score notes to animate, by index. None with reduced motion. */
  settle?: ReadonlySet<number>;

  /** Set when the edit was refused. The added notes then draw as refused. */
  refused?: boolean;
}

export const emptyOverlay = (): NoteOverlay => ({ notes: new Map(), hidden: new Set(), added: [], at: 0 });

export type Grid = "1/4" | "1/8" | "1/16" | "1/32" | "1/8T" | "1/16T" | "off";

interface GridChoice {
  grid: Grid;
  label: string;
  title: string;
}

export const GRIDS: GridChoice[] = [
  { grid: "1/4", label: "♩", title: "Quarter notes" },
  { grid: "1/8", label: "♪", title: "Eighth notes" },
  { grid: "1/16", label: "1/16", title: "Sixteenth notes" },
  {
    grid: "1/32",
    label: "1/32",
    title: "Thirty-second notes",
  },
  { grid: "1/8T", label: "♪³", title: "Eighth-note triplets" },
  {
    grid: "1/16T",
    label: "1/16³",
    title: "Sixteenth-note triplets",
  },
  { grid: "off", label: "Off", title: "No grid" },
];

/** A grid step in ticks. timebase is ticks per quarter note. 'off' gives 1. */
export function gridTicks(grid: Grid, timebase: number): number {
  if (grid === "off") {
    return 1;
  }

  const triplet = grid.endsWith("T");
  const parts = Number(grid.slice(2).replace("T", ""));
  const ticks = ((timebase * 4) / parts) * (triplet ? 2 / 3 : 1);
  return Math.max(1, Math.round(ticks));
}

/**
 * The tick rounded to the nearest multiple of step. With 'floor', the
 * multiple at or before the tick.
 */
export function snapTick(tick: number, step: number, mode: "round" | "floor" = "round"): number {
  if (step <= 1) {
    return mode === "round" ? Math.round(tick) : Math.floor(tick);
  }

  return (mode === "round" ? Math.round(tick / step) : Math.floor(tick / step + 1e-9)) * step;
}
