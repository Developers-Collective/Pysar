import { type ScoreModel } from "../scoreModel";
import type { Gesture, GestureContext } from "./gestureTypes";
import type { Outcome } from "./scoreEditTypes";

/**
 * For lines that play more than once, report the play count and warn that
 * editing changes every occurrence. Return an empty string otherwise.
 */
export function shared(gesture: Gesture, context: GestureContext): string {
  let most = 0;
  const tracks = new Set<number>();
  for (const target of gesture.targets) {
    const info = context.editing.info(target);
    if (!info) {
      continue;
    }

    most = Math.max(most, info.plays);
    for (const track of info.tracks) {
      tracks.add(track);
    }
  }
  if (most <= 1) {
    return "";
  }

  return `Plays ${most}×${tracks.size > 1 ? ` on tracks ${[...tracks].join(", ")}` : ""}: editing changes all of them`;
}

export function sharedInsert(planned: Outcome): string {
  if (!planned.ok || planned.added.length <= 1) {
    return "";
  }

  return `Its code plays ${planned.added.length}×: the note comes in every time`;
}

export function inBeats(ticks: number, model: ScoreModel): string {
  const beat = model.barTicks / 4;
  for (const [name, size] of [
    ["♩", beat],
    ["♪", beat / 2],
    ["1/16", beat / 4],
    ["1/32", beat / 8],
  ] as const) {
    const count = ticks / size;
    if (Number.isInteger(count) && count <= 16) {
      return ` (${count === 1 ? "" : `${count}×`}${name})`;
    }
  }
  return "";
}
