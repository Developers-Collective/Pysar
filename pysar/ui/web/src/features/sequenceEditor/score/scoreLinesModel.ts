import { count } from "../../../core/wording/words";
import type { ScoreModel } from "./scoreModel";

/**
 * Format line hints, like "line 12" or "lines 12, 40, 41 and 3 more". When all
 * lines are consecutive, join the first and last with an en dash.
 */
export function formatLines(lines: Iterable<number>): string {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  if (!sorted.length) {
    return "";
  }

  if (sorted.length === 1) {
    return `line ${count(sorted[0]!)}`;
  }

  if (sorted.at(-1)! - sorted[0]! === sorted.length - 1) {
    return `lines ${count(sorted[0]!)}–${count(sorted.at(-1)!)}`;
  }

  const shown = sorted.slice(0, 3).map(count).join(", ");
  return `lines ${shown}${sorted.length > 3 ? ` and ${count(sorted.length - 3)} more` : ""}`;
}

/**
 * Where the playback position lies relative to a range picked on the ruler.
 *
 * 'end' means playback reached the range's end. The caller then plays the
 * range again with Loop on, or waits at its start. 'outside' means a seek left
 * the range. The caller then lets go of the range.
 */
export function rangeStep(range: readonly [number, number], position: number): "inside" | "end" | "outside" {
  if (position < range[0] - 0.25 || position > range[1] + 1) {
    return "outside";
  }

  return position >= range[1] - 0.02 ? "end" : "inside";
}

interface ScoreGridLine {
  at: number;
  bar: number;
  beat: number;
}

/**
 * The bar and beat lines from one time to another, in seconds. Beat lines are
 * left out when they'd be closer than 7px at pps pixels per second.
 */
export function gridLines(
  model: ScoreModel,
  from: number,
  to: number,
  pps: number,
): {
  at: number;
  bar: number;
  beat: number;
}[] {
  const beat = model.barTicks / 4;
  const lines: ScoreGridLine[] = [];
  const first = Math.max(0, Math.floor(model.tickAt(Math.max(0, from)) / beat));
  const last = Math.ceil(model.tickAt(to) / beat);

  // Beat lines need 7px of space. Bar lines draw at any zoom, and the ruler
  // thins out their numbers. Only every few bars draw when over 4,000 beats
  // are in view.
  const beatPx = (model.timeAt(beat * (first + 1)) - model.timeAt(beat * first)) * pps;
  const step = last - first > 4000 ? Math.ceil((last - first) / 4000) * 4 : 1;
  for (let index = first - (first % 4); index <= last; index += step) {
    if (index % 4 !== 0 && beatPx < 7) {
      continue;
    }

    lines.push({ at: model.timeAt(index * beat), bar: Math.floor(index / 4) + 1, beat: (index % 4) + 1 });
  }
  return lines;
}

/**
 * The tempo in BPM that plays at a time, like 161. It's rounded to a whole
 * number, and null when the score has no tempo.
 */
export function tempoAt(model: ScoreModel, seconds: number): number | null {
  let bpm: number | null = null;
  for (const change of model.score.tempo) {
    if (change.at > seconds) {
      break;
    }

    bpm = Math.round(change.bpm);
  }

  return bpm ?? (model.score.tempo[0] ? Math.round(model.score.tempo[0].bpm) : null);
}

/** A time as bar.beat, like "12.3". */
export function barOf(model: ScoreModel, seconds: number): string {
  const tick = model.tickAt(seconds);
  const beat = model.barTicks / 4;
  return `${Math.floor(tick / model.barTicks) + 1}.${Math.floor((tick % model.barTicks) / beat) + 1}`;
}

/**
 * The 1-based numbers of the lines in text that differ from baseline.
 *
 * changed holds the lines that are new or edited. removed holds the line right
 * below each spot where baseline had lines that text lacks.
 *
 * The lines that both texts share at the start and the end are skipped. The
 * rest is compared with an LCS diff. A rest too large for that diff counts as
 * changed.
 */
export function changedLines(baseline: string, text: string): { changed: Set<number>; removed: Set<number> } {
  const changed = new Set<number>();
  const removed = new Set<number>();
  if (baseline === text) {
    return { changed, removed };
  }

  const a = baseline.split("\n");
  const b = text.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const m = endA - start;
  const n = endB - start;
  if (!n) {
    removed.add(Math.min(start + 1, b.length));
    return { changed, removed };
  }
  if (!m || m * n > 4_000_000) {
    for (let i = start; i < endB; i++) {
      changed.add(i + 1);
    }
    return { changed, removed };
  }
  const table = new Uint32Array((m + 1) * (n + 1));
  const at = (i: number, j: number) => i * (n + 1) + j;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      table[at(i, j)] =
        a[start + i] === b[start + j]
          ? table[at(i + 1, j + 1)]! + 1
          : Math.max(table[at(i + 1, j)]!, table[at(i, j + 1)]!);
    }
  }
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[start + i] === b[start + j]) {
      i++;
      j++;
    } else if (table[at(i + 1, j)]! >= table[at(i, j + 1)]!) {
      removed.add(start + j + 1);
      i++;
    } else {
      changed.add(start + j + 1);
      j++;
    }
  }
  for (; j < n; j++) {
    changed.add(start + j + 1);
  }
  if (i < m) {
    removed.add(Math.min(start + n + 1, b.length));
  }
  for (const line of changed) {
    removed.delete(line);
  }
  return { changed, removed };
}

export const LABEL_LINE = /^\s*(?:::)?[^\s:,;#]+:\s*(?:[;#].*)?$/;

/**
 * The tracks to show in the code's gutter, by 1-based line number.
 *
 * A line gets the tracks that ran it. A code line that no track ran gets the
 * tracks of the nearest run line or label above it. Blank lines and comments
 * get none.
 */
export function gutterTracks(model: ScoreModel, source: string): Map<number, number[]> {
  const result = new Map<number, number[]>();
  const lines = source.split("\n");
  let section: number[] | null = null;
  for (let number = 1; number <= lines.length; number++) {
    const text = lines[number - 1]!;
    if (LABEL_LINE.test(text)) {
      section = model.lineTracks.get(number) ?? null;
    }
    const own = model.lineTracks.get(number);

    // A run line's tracks carry over to the following code up to the next
    // label.
    if (own) {
      result.set(number, own);
      section = own;
    } else if (section && text.trim() && !/^\s*(?:;|#)/.test(text)) {
      result.set(number, section);
    }
  }
  return result;
}
