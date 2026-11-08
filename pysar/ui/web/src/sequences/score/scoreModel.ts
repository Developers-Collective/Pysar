import type { SequenceScore } from '../../../shared/sequences';
import type { NoteOverlay } from './editing/noteOverlay';

// The editor score's model built from a SequenceScore. Holds per-track key ranges and notes,
// line-to-note maps and the tempo map for bars and beats. Also diffs lines against the last
// applied text.

/** A score note. During an edit (withOverlay) it can be hidden, edited, or a ghost: added
    (awaiting its score) or refused. */
export type ScoreNote = SequenceScore['notes'][number] & { hidden?: boolean; edited?: boolean; ghost?: 'added' | 'refused' };
export type ScoreMark = SequenceScore['marks'][number];

export interface ScoreTrack {
  track: number;
  /** Key range, widened to at least a fifth so a single key isn't one tall bar. */
  low: number; high: number;
  /** Indices into score.notes, by start time. */
  notes: number[];
  /** Longest note length. Bounds the search for notes reaching into a time range. */
  longest: number;
  programs: SequenceScore['tracks'][number]['programs'];
  /** Labels reached, in time order. They mark sections in the piano roll. */
  sections: ScoreMark[];
  /** Calls and jumps, drawn as ticks on the lane. */
  flow: ScoreMark[];
  /** Short instrument summary. */
  instrument: string;
}

export interface ScoreModel {
  score: SequenceScore & { notes: ScoreNote[] };
  /** Seconds drawn: the pass length, or the last note's end. */
  scale: number;
  tracks: ScoreTrack[];
  byTrack: Map<number, ScoreTrack>;
  /** Score line to the notes it played. */
  lineNotes: Map<number, number[]>;
  /** Score line to the tracks that ran it, notes or not. Used for gutter colors. */
  lineTracks: Map<number, number[]>;
  /** null for a sound that holds its last notes. */
  loop: { start: number; end: number } | null;
  cut: number | null;
  /** Four beats. Sequences store no meter, and bars are always 4/4. */
  barTicks: number;
  timeAt(tick: number): number;
  tickAt(seconds: number): number;
  /** Label marks to show as flags above the lanes. */
  flags: ScoreMark[];
  /** The unedited model this overlay model was built from (withOverlay). */
  base?: ScoreModel;
  /** Start time and notes of the drop animation. */
  settle?: { at: number; notes: ReadonlySet<number> };
}

const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const keyName = (key: number) => `${NOTES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
export const isBlackKey = (key: number) => [1, 3, 6, 8, 10].includes(key % 12);
const ANONYMOUS = /^_entry_[\da-f]+$/i;
export const anonymous = (name: string | null) => !name || ANONYMOUS.test(name);

export function buildModel(score: SequenceScore, publicLabels: Set<string>): ScoreModel {
  const notes: ScoreNote[] = score.notes;
  const lastEnd = notes.reduce((end, note) => Math.max(end, note.end), 0);
  const scale = score.seconds !== null && score.seconds > 0 ? score.seconds : Math.max(score.loop?.end ?? 0, lastEnd, 0.001);
  const byTrack = new Map<number, ScoreTrack>();
  const trackOf = (number: number) => {
    let track = byTrack.get(number);
    if (!track) {
      const programs = score.tracks.find(each => each.track === number)?.programs ?? [];
      track = { track: number, low: 127, high: 0, notes: [], longest: 0, programs, sections: [], flow: [], instrument: instrumentOf(programs) };
      byTrack.set(number, track);
    }
    return track;
  };
  for (const each of score.tracks) trackOf(each.track);
  const lineNotes = new Map<number, number[]>();
  notes.forEach((note, index) => {
    if (note.hidden) return;
    const track = trackOf(note.track);
    track.notes.push(index);
    track.low = Math.min(track.low, note.key); track.high = Math.max(track.high, note.key);
    track.longest = Math.max(track.longest, note.end - note.at);
    const list = lineNotes.get(note.line);
    if (list) list.push(index); else lineNotes.set(note.line, [index]);
  });
  const lineTracks = new Map<number, number[]>();
  const runs = (line: number, track: number) => {
    if (line <= 0) return;
    const list = lineTracks.get(line);
    if (!list) lineTracks.set(line, [track]);
    else if (!list.includes(track)) list.push(track);
  };
  for (const note of notes) if (!note.hidden) runs(note.line, note.track);
  for (const mark of score.marks) {
    // An open_track line is run by the opening track, not the opened one. Track 0's mark sits
    // at the start label. Track 0 runs that line itself.
    if (mark.kind === 'opentrack') { if (mark.track === 0) runs(mark.line, 0); continue; }
    runs(mark.line, mark.track);
    const track = byTrack.get(mark.track);
    if (!track) continue;
    if (mark.kind === 'label') track.sections.push(mark);
    else if (mark.kind === 'call' || mark.kind === 'jump') track.flow.push(mark);
  }
  for (const track of byTrack.values()) {
    if (track.low > track.high) { track.low = 60; track.high = 60; }
    const room = 7 - (track.high - track.low);
    if (room > 0) { track.low = Math.max(0, track.low - Math.floor(room / 2)); track.high = Math.min(127, track.high + Math.ceil(room / 2)); }
    for (const list of [track.notes]) list.sort((a, b) => notes[a]!.at - notes[b]!.at);
  }
  const tracks = [...byTrack.values()].filter(track => track.notes.length || score.tracks.some(each => each.track === track.track))
    .sort((a, b) => a.track - b.track);
  const tempo = score.tempo.length ? score.tempo : [{ tick: 0, at: 0, bpm: 120 }];
  const timebase = score.timebase > 0 ? score.timebase : 48;
  // Binary search for the tempo change in effect at a tick or time.
  const changeAt = (key: 'tick' | 'at', value: number) => {
    let lo = 0, hi = tempo.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >>> 1; if (tempo[mid]![key] <= value) lo = mid; else hi = mid - 1; }
    return tempo[lo]!;
  };
  const timeAt = (tick: number) => {
    const change = changeAt('tick', tick);
    return change.bpm > 0 ? change.at + (tick - change.tick) * 60 / (change.bpm * timebase) : change.at;
  };
  const tickAt = (seconds: number) => {
    const change = changeAt('at', seconds);
    return change.bpm > 0 ? change.tick + (seconds - change.at) * change.bpm * timebase / 60 : change.tick;
  };
  // Flags are the public labels the first track reaches, first occurrence only. Showing every
  // track's labels would crowd them.
  const flagged = new Set<string>();
  const conductor = Math.min(...score.marks.filter(mark => mark.kind === 'label').map(mark => mark.track));
  const flags = score.marks.filter(mark => {
    if (mark.kind !== 'label' || mark.track !== conductor || !mark.name || anonymous(mark.name) || !publicLabels.has(mark.name) || flagged.has(mark.name)) return false;
    flagged.add(mark.name);
    return true;
  });
  const loop = !score.holds && score.loop && score.loop.end > score.loop.start ? score.loop : null;
  const cut = score.cut !== null && score.cut < scale - 0.5 ? score.cut : null;
  return { score, scale, tracks, byTrack, lineNotes, lineTracks, loop, cut, barTicks: timebase * 4, timeAt, tickAt, flags };
}

/** A model with the overlay's edits applied.

    Edited notes move in place, deleted ones stay at their index as hidden so selection indices
    hold, and added notes go after the score's. Each track keeps at least its old key range so a
    drag doesn't rescale the lane under the pointer. Note lines are the overlay's (current text)
    where it has them, else the score's. */
export function withOverlay(base: ScoreModel, overlay: NoteOverlay | null): ScoreModel {
  if (!overlay || (!overlay.notes.size && !overlay.hidden.size && !overlay.added.length && !overlay.settle)) return base;
  const notes: ScoreNote[] = base.score.notes.map((note, index) => {
    if (overlay.hidden.has(index)) return { ...note, hidden: true };
    const edited = overlay.notes.get(index);
    return edited ? { ...note, tick: edited.tick, at: edited.at, end: edited.end, key: edited.key, velocity: edited.velocity, edited: true } : note;
  });
  for (const note of overlay.added) notes.push({ track: note.track, tick: note.tick, at: note.at, end: note.end, key: note.key, velocity: note.velocity, line: 0, ghost: overlay.refused ? 'refused' : 'added' });
  const model = buildModel({ ...base.score, notes }, new Set(base.flags.map(flag => flag.name!)));
  for (const track of model.tracks) {
    const was = base.byTrack.get(track.track);
    if (was) { track.low = Math.min(track.low, was.low); track.high = Math.max(track.high, was.high); }
    // Keep each track's notes in time order after moves.
    track.notes.sort((a, b) => notes[a]!.at - notes[b]!.at);
  }
  // Line maps for the cursor and gutter stay in the score's line numbers.
  model.lineNotes = base.lineNotes; model.lineTracks = base.lineTracks;
  model.base = base;
  if (overlay.settle) model.settle = { at: overlay.at, notes: overlay.settle };
  return model;
}

function instrumentOf(programs: ScoreTrack['programs']): string {
  const first = programs[0];
  if (!first) return 'No notes';
  if (first.bank === null) return 'No bank';
  return first.label ?? `Program ${first.program}`;
}

/** Indices of a track's notes that sound between from and to. */
export function* visibleNotes(model: ScoreModel, track: ScoreTrack, from: number, to: number): Generator<number> {
  const notes = model.score.notes, list = track.notes;
  // First note that could still be sounding at `from`.
  let lo = 0, hi = list.length;
  const start = from - track.longest;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (notes[list[mid]!]!.at < start) lo = mid + 1; else hi = mid; }
  for (let i = lo; i < list.length; i++) {
    const note = notes[list[i]!]!;
    if (note.at > to) break;
    if (note.end >= from) yield list[i]!;
  }
}

/** Notes of the same track starting within slack seconds of a note, itself included, highest key first.

    That's its chord, or one pixel's worth when zoomed out. */
export function chordOf(model: ScoreModel, index: number, slack: number): number[] {
  const notes = model.score.notes, note = notes[index];
  const track = note ? model.byTrack.get(note.track) : undefined;
  if (!note || !track) return note ? [index] : [];
  const found = [...visibleNotes(model, track, note.at - slack, note.at + slack)].filter(each => Math.abs(notes[each]!.at - note.at) <= slack);
  if (!found.includes(index)) found.push(index);
  return found.sort((a, b) => notes[b]!.key - notes[a]!.key || a - b);
}

/** Line numbers for a hint, like "lines 12-14" or "lines 12, 40, 41 and 3 more". */
export function formatLines(lines: Iterable<number>): string {
  const sorted = [...new Set(lines)].sort((a, b) => a - b);
  if (!sorted.length) return '';
  if (sorted.length === 1) return `line ${sorted[0]!.toLocaleString('en-US')}`;
  if (sorted.at(-1)! - sorted[0]! === sorted.length - 1) return `lines ${sorted[0]!.toLocaleString('en-US')}–${sorted.at(-1)!.toLocaleString('en-US')}`;
  const shown = sorted.slice(0, 3).map(line => line.toLocaleString('en-US')).join(', ');
  return `lines ${shown}${sorted.length > 3 ? ` and ${sorted.length - 3} more` : ''}`;
}

/** Playback position relative to a picked ruler range.

    'end' lets Loop replay it or wait at its start. 'outside' (a seek elsewhere) releases the range. */
export function rangeStep(range: readonly [number, number], position: number): 'inside' | 'end' | 'outside' {
  if (position < range[0] - 0.25 || position > range[1] + 1) return 'outside';
  return position >= range[1] - 0.02 ? 'end' : 'inside';
}

/** Bar lines, plus beats where there's room, between two times. */
export function gridLines(model: ScoreModel, from: number, to: number, pps: number): { at: number; bar: number; beat: number }[] {
  const beat = model.barTicks / 4;
  const lines: { at: number; bar: number; beat: number }[] = [];
  const first = Math.max(0, Math.floor(model.tickAt(Math.max(0, from)) / beat));
  const last = Math.ceil(model.tickAt(to) / beat);
  // Beats need 7px of spacing. Bars always draw and the ruler thins their numbers.
  const beatPx = (model.timeAt(beat * (first + 1)) - model.timeAt(beat * first)) * pps;
  const step = last - first > 4000 ? Math.ceil((last - first) / 4000) * 4 : 1;
  for (let index = first - (first % 4); index <= last; index += step) {
    if (index % 4 !== 0 && beatPx < 7) continue;
    lines.push({ at: model.timeAt(index * beat), bar: Math.floor(index / 4) + 1, beat: (index % 4) + 1 });
  }
  return lines;
}

/** A time as bar.beat, like "12.3". */
export function barOf(model: ScoreModel, seconds: number): string {
  const tick = model.tickAt(seconds), beat = model.barTicks / 4;
  return `${Math.floor(tick / model.barTicks) + 1}.${Math.floor((tick % model.barTicks) / beat) + 1}`;
}

/** Lines that differ from baseline: changed or new, plus lines right below a deletion (removed).

    Strips common ends first. The middle uses an LCS diff while small, else counts as all changed. */
export function changedLines(baseline: string, text: string): { changed: Set<number>; removed: Set<number> } {
  const changed = new Set<number>(), removed = new Set<number>();
  if (baseline === text) return { changed, removed };
  const a = baseline.split('\n'), b = text.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const m = endA - start, n = endB - start;
  if (!n) { removed.add(Math.min(start + 1, b.length)); return { changed, removed }; }
  if (!m || m * n > 4_000_000) { for (let i = start; i < endB; i++) changed.add(i + 1); return { changed, removed }; }
  const table = new Uint32Array((m + 1) * (n + 1));
  const at = (i: number, j: number) => i * (n + 1) + j;
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) {
    table[at(i, j)] = a[start + i] === b[start + j] ? table[at(i + 1, j + 1)]! + 1 : Math.max(table[at(i + 1, j)]!, table[at(i, j + 1)]!);
  }
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (a[start + i] === b[start + j]) { i++; j++; }
    else if (table[at(i + 1, j)]! >= table[at(i, j + 1)]!) { removed.add(start + j + 1); i++; }
    else { changed.add(start + j + 1); j++; }
  }
  for (; j < n; j++) changed.add(start + j + 1);
  if (i < m) removed.add(Math.min(start + n + 1, b.length));
  for (const line of changed) removed.delete(line);
  return { changed, removed };
}

const LABEL_LINE = /^\s*(?:::)?[^\s:,;#]+:\s*(?:[;#].*)?$/;
/** Gutter tracks per line: those that ran the line, or else those that reached its section's label. */
export function gutterTracks(model: ScoreModel, source: string): Map<number, number[]> {
  const result = new Map<number, number[]>();
  const lines = source.split('\n');
  let section: number[] | null = null;
  for (let number = 1; number <= lines.length; number++) {
    const text = lines[number - 1]!;
    if (LABEL_LINE.test(text)) section = model.lineTracks.get(number) ?? null;
    const own = model.lineTracks.get(number);
    // A run line's tracks carry over to the following code up to the next label.
    if (own) { result.set(number, own); section = own; }
    else if (section && text.trim() && !/^\s*(?:;|#)/.test(text)) result.set(number, section);
  }
  return result;
}
