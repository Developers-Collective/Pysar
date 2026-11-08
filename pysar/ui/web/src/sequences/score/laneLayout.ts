import { clamp } from '../../common';
import type { Row } from './scoreDrawing';
import type { ScoreTrack } from './scoreModel';

const COMPACT_MIN = 18, COMPACT_MAX = 30;
const KEY_PX = 9, ROLL_MIN = 104, ROLL_MAX = 320;
// Spare room (as with the score alone) grows closed lanes up to CLOSED_GROW. Open lanes get the rest.
const CLOSED_GROW = 52, ROLL_GROW = 560;
// Height of the velocity strip under an open lane.
export const VELOCITY_STRIP = 28;

/** Lays out lane heights. Open lanes are as tall as their key range and closed ones share the rest.

    Spare room makes lanes taller, open ones most. */
export function layoutLanes(tracks: readonly ScoreTrack[], shown: ReadonlySet<number>, lanesRoom: number, strip: number): Row[] {
  // Cap an open lane at two thirds of the room to keep the others in sight.
  const rollOf = (track: ScoreTrack) => clamp((track.high - track.low + 1) * KEY_PX, ROLL_MIN, Math.max(ROLL_MIN, Math.min(ROLL_MAX, lanesRoom * 0.66))) + strip;
  const open = tracks.filter(track => shown.has(track.track));
  const closed = tracks.length - open.length;
  let heights: number[];
  // All lanes open: share the room evenly.
  if (!closed && open.length) {
    const each = Math.max(ROLL_MIN + strip, Math.floor(lanesRoom / open.length));
    heights = tracks.map(track => Math.max(each, Math.min(ROLL_MAX + strip, rollOf(track))));
  } else {
    const room = lanesRoom - open.reduce((sum, track) => sum + rollOf(track), 0);
    const compact = clamp(Math.floor(room / Math.max(1, closed)), COMPACT_MIN, COMPACT_MAX);
    heights = tracks.map(track => shown.has(track.track) ? rollOf(track) : compact);
    let left = lanesRoom - heights.reduce((sum, height) => sum + height, 0);
    if (left > 0 && closed) {
      const grow = Math.max(0, Math.min(CLOSED_GROW - compact, Math.floor(left / closed)));
      heights = heights.map((height, i) => shown.has(tracks[i]!.track) ? height : height + grow);
      left -= grow * closed;
    }
    if (left > 0 && open.length) {
      const grow = Math.floor(left / open.length);
      heights = heights.map((height, i) => shown.has(tracks[i]!.track) ? Math.min(ROLL_GROW + strip, height + grow) : height);
    }
  }
  let top = 0;
  return tracks.map((track, index) => {
    const isOpen = shown.has(track.track);
    const row: Row = { track, top, height: heights[index]!, expanded: isOpen, index, ...(isOpen && strip ? { strip } : {}) };
    top += row.height;
    return row;
  });
}
