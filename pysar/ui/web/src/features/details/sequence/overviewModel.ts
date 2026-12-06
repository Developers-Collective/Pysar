// The host's SequenceOverview, cleaned before Details draws it. Negative or
// non-finite times become unknown. Empty spans, loops that don't go forward
// and tempo changes without a valid bpm are dropped. The score and the ruler
// never see NaN or Infinity. missingPrograms() reads the overview for the
// warning under the bank.

import type { SequenceOverview } from "../../../../shared/sequences";
import { NO_INSTRUMENT } from "../../sequenceEditor/sequenceFacts";

/**
 * The programs that the tracks play but the bank doesn't hold, like [4, 7].
 * The list is ascending and holds each program once. Their notes play
 * nothing. A program played without any bank counts as missing too.
 */
export function missingPrograms(overview: SequenceOverview): number[] {
  const missing = overview.tracks
    .flatMap(track => track.programs)
    .filter(each => each.label === NO_INSTRUMENT || each.bank === null)
    .map(each => each.program);

  return [...new Set(missing)].sort((a, b) => a - b);
}

const time = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

export function saneOverview(overview: SequenceOverview): SequenceOverview {
  const start = time(overview.loop?.start);
  const end = time(overview.loop?.end);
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
