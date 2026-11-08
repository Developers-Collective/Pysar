// The note overlay the score draws until the edited code's score arrives: changed notes, deleted
// notes and new ones. Used for drag previews and for edits awaiting their score (useNoteEditing.ts).
// Also the snap grid.

/** A note in the score's ticks and seconds. */
export interface DrawnNote { track: number; tick: number; at: number; end: number; key: number; velocity: number; line: number }

export interface NoteOverlay {
  /** Changed score notes, by index. */
  notes: Map<number, DrawnNote>;
  /** Deleted score notes. */
  hidden: Set<number>;
  /** New notes, one entry per time they play. */
  added: DrawnNote[];
  /** Creation time, for the settle animation (none with reduced motion). */
  at: number;
  /** The dropped notes to animate. */
  settle?: ReadonlySet<number>;
  /** The edit was refused. Drawn as invalid. */
  refused?: boolean;
}

export const emptyOverlay = (): NoteOverlay => ({ notes: new Map(), hidden: new Set(), added: [], at: 0 });

export type Grid = '1/4' | '1/8' | '1/16' | '1/32' | '1/8T' | '1/16T' | 'off';
export const GRIDS: { grid: Grid; label: string; title: string }[] = [
  { grid: '1/4', label: '♩', title: 'Quarter notes' }, { grid: '1/8', label: '♪', title: 'Eighth notes' },
  { grid: '1/16', label: '1/16', title: 'Sixteenth notes' }, { grid: '1/32', label: '1/32', title: 'Thirty-second notes' },
  { grid: '1/8T', label: '♪³', title: 'Eighth-note triplets' }, { grid: '1/16T', label: '1/16³', title: 'Sixteenth-note triplets' },
  { grid: 'off', label: 'Off', title: 'No grid' },
];

/** A grid step in ticks. timebase is ticks per quarter note. 'off' gives 1. */
export function gridTicks(grid: Grid, timebase: number): number {
  if (grid === 'off') return 1;
  const triplet = grid.endsWith('T'), parts = Number(grid.slice(2).replace('T', ''));
  const ticks = timebase * 4 / parts * (triplet ? 2 / 3 : 1);
  return Math.max(1, Math.round(ticks));
}

/** Snaps a tick to the nearest step, or with 'floor' to the step at or before it. */
export function snapTick(tick: number, step: number, mode: 'round' | 'floor' = 'round'): number {
  if (step <= 1) return mode === 'round' ? Math.round(tick) : Math.floor(tick);
  return (mode === 'round' ? Math.round(tick / step) : Math.floor(tick / step + 1e-9)) * step;
}
