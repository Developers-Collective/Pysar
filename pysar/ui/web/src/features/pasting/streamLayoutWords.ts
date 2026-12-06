import type { SequenceTrack } from "../../../shared/pasting";
import { andList, plural } from "../../core/wording/words";
import { isAllInOne, type LayoutProblem, presetOf, type StreamLayout } from "./streamLayout";

/**
 * The stream tracks panel's warning about stream tracks that will be silent
 * (silentStreamTracks). count is how many stream tracks the layout has.
 */
export function silenceText(silent: readonly number[], count: number): string {
  const [one] = silent;
  if (count <= 1) {
    return "No selected tracks play notes. The stream will be silent.";
  }

  return silent.length === 1 && one !== undefined
    ? `Stream track ${one} will be silent.`
    : `Stream tracks ${andList(silent.map(String))} will be silent.`;
}

export function layoutProblemText(problem: LayoutProblem): string {
  return problem.kind === "nothing"
    ? "No tracks selected. Select a track."
    : `Too many tracks. Reduce to ${problem.limit} or fewer.`;
}

/**
 * The Tracks button summary, like "Drums apart" or "1 stream track (9 of 12
 * tracks)". tracks is null until the host reports them.
 */
export function layoutSummary(
  layout: StreamLayout | null,
  tracks: readonly SequenceTrack[] | null,
  limit: number,
  platform: string,
): string {
  const total = layout?.places.length ?? 0;
  const going = layout?.places.filter(each => each.place !== null).length ?? 0;
  if (limit <= 1) {
    return !layout || going === total ? "All tracks" : `${going} of ${total} tracks`;
  }

  if (isAllInOne(layout) || !layout) {
    return "All in one";
  }

  const streams = plural(layout.count, "stream track");
  if (going < total) {
    return `${streams} (${going} of ${total} tracks)`;
  }

  const preset = tracks ? presetOf(layout, tracks, limit, platform) : null;
  return preset === "drums" ? "Drums apart" : preset === "each" ? `One each (${streams})` : streams;
}
