// Cleans the host's SequenceOverview before the inspector draws it. Negative or non-finite times
// become unknown and empty spans or loops are dropped. The score and ruler never see NaN or Infinity.
import type { SequenceOverview } from "../../shared/sequences";

const time = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

export function saneOverview(overview: SequenceOverview): SequenceOverview {
  const start = time(overview.loop?.start), end = time(overview.loop?.end);
  return {
    ...overview,
    seconds: time(overview.seconds),
    loop: start !== null && end !== null && end > start ? { start, end } : null,
    cut: time(overview.cut ?? null),
    tempo: (overview.tempo ?? []).filter(each => time(each.at) !== null && Number.isFinite(each.bpm) && each.bpm > 0),
    tracks: (overview.tracks ?? []).map(track => ({
      ...track,
      spans: (track.spans ?? []).filter(([from, to]) => time(from) !== null && time(to) !== null && to >= from),
      level: Number.isFinite(track.level) ? track.level : 0,
    })),
  };
}
