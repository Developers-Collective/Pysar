// The model of the editor's score, built from a SequenceScore by buildModel().
// The model holds each track's key range and notes. It maps each MML line to
// the notes and tracks that ran it. Its tempo map converts ticks to seconds
// and back.

import type { SequenceScore } from "../../../../shared/sequences";
import type { NoteOverlay } from "./editing/noteOverlay";

/**
 * A note of the score. withOverlay sets the flags during an edit: hidden on
 * a deleted note and edited on a changed one. A note that the edit adds is a
 * ghost. Its ghost flag reads 'refused' when the edit was refused.
 */
export type ScoreNote = SequenceScore["notes"][number] & {
  hidden?: boolean;
  edited?: boolean;
  ghost?: "added" | "refused";
};
export type ScoreMark = SequenceScore["marks"][number];

/** A track with notes and metadata needed to draw its lane. */
export interface ScoreTrack {
  track: number;

  /**
   * Key range, widened to at least a fifth so a single key isn't one tall bar.
   */
  low: number;
  high: number;

  /** Indices into score.notes, by start time. */
  notes: number[];

  /**
   * The length of the track's longest note, in seconds. It bounds the search
   * for notes that reach into a time range.
   */
  longest: number;
  programs: SequenceScore["tracks"][number]["programs"];

  /** Labels reached, in time order. They mark sections in the piano roll. */
  sections: ScoreMark[];

  /** Calls and jumps, drawn as ticks on the lane. */
  flow: ScoreMark[];

  /**
   * What the track plays: the label of its first program, like "Drum set".
   * A program without a label reads "Program 12". The text is "No bank"
   * when the program has no bank and "No notes" when the track has no
   * program.
   */
  instrument: string;
}

/** The derived tracks and timing used by score drawing and input. */
export interface ScoreModel {
  score: SequenceScore & { notes: ScoreNote[] };

  /** Seconds drawn: the pass length, or the last note's end. */
  scale: number;
  tracks: ScoreTrack[];
  byTrack: Map<number, ScoreTrack>;

  /** The indices of the notes that each MML line played, by line number. */
  lineNotes: Map<number, number[]>;

  /**
   * The tracks that ran each MML line, by line number. A line counts whether
   * it played a note or not. The gutter colors lines by these tracks.
   */
  lineTracks: Map<number, number[]>;

  /**
   * The loop of the pass, in seconds. null when the pass doesn't loop.
   *
   * Also null for a sound that holds its last notes. score.loop is then the
   * loop of those notes' waves, and the score doesn't draw it.
   */
  loop: { start: number; end: number } | null;

  /** Seconds where the host stopped a pass that ran too long, or null. */
  cut: number | null;

  /** Ticks per bar. Sequences store no meter, so a bar is always four beats. */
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

const NOTES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
export const keyName = (key: number) => `${NOTES[((key % 12) + 12) % 12]}${Math.floor(key / 12) - 1}`;
export const isBlackKey = (key: number) => [1, 3, 6, 8, 10].includes(key % 12);
const ANONYMOUS = /^_entry_[\da-f]+$/i;
export const anonymous = (name: string | null) => !name || ANONYMOUS.test(name);

export function buildModel(score: SequenceScore, publicLabels: Set<string>): ScoreModel {
  const notes: ScoreNote[] = score.notes;
  const lastEnd = notes.reduce((end, note) => Math.max(end, note.end), 0);
  const scale =
    score.seconds !== null && score.seconds > 0 ? score.seconds : Math.max(score.loop?.end ?? 0, lastEnd, 0.001);
  const byTrack = new Map<number, ScoreTrack>();
  const trackOf = (number: number) => {
    let track = byTrack.get(number);
    if (!track) {
      const programs = score.tracks.find(each => each.track === number)?.programs ?? [];
      track = {
        track: number,
        low: 127,
        high: 0,
        notes: [],
        longest: 0,
        programs,
        sections: [],
        flow: [],
        instrument: instrumentOf(programs),
      };
      byTrack.set(number, track);
    }
    return track;
  };
  for (const each of score.tracks) {
    trackOf(each.track);
  }
  const lineNotes = new Map<number, number[]>();
  notes.forEach((note, index) => {
    if (note.hidden) {
      return;
    }

    const track = trackOf(note.track);
    track.notes.push(index);
    track.low = Math.min(track.low, note.key);
    track.high = Math.max(track.high, note.key);
    track.longest = Math.max(track.longest, note.end - note.at);
    const list = lineNotes.get(note.line);
    if (list) {
      list.push(index);
    } else {
      lineNotes.set(note.line, [index]);
    }
  });
  const lineTracks = new Map<number, number[]>();
  const runs = (line: number, track: number) => {
    if (line <= 0) {
      return;
    }

    const list = lineTracks.get(line);
    if (!list) {
      lineTracks.set(line, [track]);
    } else if (!list.includes(track)) {
      list.push(track);
    }
  };
  for (const note of notes) {
    if (!note.hidden) {
      runs(note.line, note.track);
    }
  }
  for (const mark of score.marks) {
    // An open_track line is run by the opening track, not the opened one. Track
    // 0's mark sits at the start label. Track 0 runs that line itself.
    if (mark.kind === "opentrack") {
      if (mark.track === 0) {
        runs(mark.line, 0);
      }
      continue;
    }
    runs(mark.line, mark.track);
    const track = byTrack.get(mark.track);
    if (!track) {
      continue;
    }

    if (mark.kind === "label") {
      track.sections.push(mark);
    } else if (mark.kind === "call" || mark.kind === "jump") {
      track.flow.push(mark);
    }
  }
  for (const track of byTrack.values()) {
    if (track.low > track.high) {
      track.low = 60;
      track.high = 60;
    }
    const room = 7 - (track.high - track.low);
    if (room > 0) {
      track.low = Math.max(0, track.low - Math.floor(room / 2));
      track.high = Math.min(127, track.high + Math.ceil(room / 2));
    }
    for (const list of [track.notes]) {
      list.sort((a, b) => notes[a]!.at - notes[b]!.at);
    }
  }
  const tracks = [...byTrack.values()]
    .filter(track => track.notes.length || score.tracks.some(each => each.track === track.track))
    .sort((a, b) => a.track - b.track);
  const tempo = score.tempo.length ? score.tempo : [{ tick: 0, at: 0, bpm: 120 }];
  const timebase = score.timebase > 0 ? score.timebase : 48;

  // Binary search for the tempo change in effect at a tick or time.
  const changeAt = (key: "tick" | "at", value: number) => {
    let lo = 0;
    let hi = tempo.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (tempo[mid]![key] <= value) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return tempo[lo]!;
  };
  const timeAt = (tick: number) => {
    const change = changeAt("tick", tick);
    return change.bpm > 0 ? change.at + ((tick - change.tick) * 60) / (change.bpm * timebase) : change.at;
  };
  const tickAt = (seconds: number) => {
    const change = changeAt("at", seconds);
    return change.bpm > 0 ? change.tick + ((seconds - change.at) * change.bpm * timebase) / 60 : change.tick;
  };

  // Flags are the public labels that the lowest track with labels reaches,
  // each at its first occurrence. Showing every track's labels would crowd
  // them.
  const flagged = new Set<string>();
  const conductor = Math.min(...score.marks.filter(mark => mark.kind === "label").map(mark => mark.track));
  const flags = score.marks.filter(mark => {
    if (
      mark.kind !== "label" ||
      mark.track !== conductor ||
      !mark.name ||
      anonymous(mark.name) ||
      !publicLabels.has(mark.name) ||
      flagged.has(mark.name)
    ) {
      return false;
    }

    flagged.add(mark.name);
    return true;
  });
  const loop = !score.holds && score.loop && score.loop.end > score.loop.start ? score.loop : null;
  const cut = score.cut !== null && score.cut < scale - 0.5 ? score.cut : null;
  return {
    score,
    scale,
    tracks,
    byTrack,
    lineNotes,
    lineTracks,
    loop,
    cut,
    barTicks: timebase * 4,
    timeAt,
    tickAt,
    flags,
  };
}

/**
 * Return base with the overlay's edits applied. A null or empty overlay
 * returns base itself.
 *
 * Edited notes keep their indices and take their new times and keys. Deleted
 * notes stay hidden at their indices so selections remain valid. Added notes
 * come after the score's notes. Each track keeps at least its old key range
 * so a drag doesn't rescale the lane under the pointer. The maps from lines
 * to notes and tracks stay those of base.
 */
export function withOverlay(base: ScoreModel, overlay: NoteOverlay | null): ScoreModel {
  if (!overlay || (!overlay.notes.size && !overlay.hidden.size && !overlay.added.length && !overlay.settle)) {
    return base;
  }

  const notes: ScoreNote[] = base.score.notes.map((note, index) => {
    if (overlay.hidden.has(index)) {
      return { ...note, hidden: true };
    }

    const edited = overlay.notes.get(index);
    return edited
      ? {
          ...note,
          tick: edited.tick,
          at: edited.at,
          end: edited.end,
          key: edited.key,
          velocity: edited.velocity,
          edited: true,
        }
      : note;
  });
  for (const note of overlay.added) {
    notes.push({
      track: note.track,
      tick: note.tick,
      at: note.at,
      end: note.end,
      key: note.key,
      velocity: note.velocity,
      line: 0,
      ghost: overlay.refused ? "refused" : "added",
    });
  }
  const model = buildModel({ ...base.score, notes }, new Set(base.flags.map(flag => flag.name!)));
  for (const track of model.tracks) {
    const was = base.byTrack.get(track.track);
    if (was) {
      track.low = Math.min(track.low, was.low);
      track.high = Math.max(track.high, was.high);
    }

    // Keep each track's notes in time order after moves.
    track.notes.sort((a, b) => notes[a]!.at - notes[b]!.at);
  }

  // Line maps for the cursor and gutter stay in the score's line numbers.
  model.lineNotes = base.lineNotes;
  model.lineTracks = base.lineTracks;
  model.base = base;
  if (overlay.settle) {
    model.settle = { at: overlay.at, notes: overlay.settle };
  }
  return model;
}

function instrumentOf(programs: ScoreTrack["programs"]): string {
  const first = programs[0];
  if (!first) {
    return "No notes";
  }

  if (first.bank === null) {
    return "No bank";
  }

  return first.label ?? `Program ${first.program}`;
}

/** Indices of a track's notes that sound between from and to. */
export function* visibleNotes(model: ScoreModel, track: ScoreTrack, from: number, to: number): Generator<number> {
  const notes = model.score.notes;
  const list = track.notes;

  // First note that could still be sounding at `from`.
  let lo = 0;
  let hi = list.length;
  const start = from - track.longest;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[list[mid]!]!.at < start) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  for (let i = lo; i < list.length; i++) {
    const note = notes[list[i]!]!;
    if (note.at > to) {
      break;
    }

    if (note.end >= from) {
      yield list[i]!;
    }
  }
}

/**
 * The notes on the same track as note index that start within slack seconds
 * of it, index included. Highest keys come first.
 *
 * A small slack gives the note's chord. Zoomed out, a slack of a few pixels
 * also takes in notes that only start close together.
 */
export function chordOf(model: ScoreModel, index: number, slack: number): number[] {
  const notes = model.score.notes;
  const note = notes[index];
  const track = note ? model.byTrack.get(note.track) : undefined;
  if (!note || !track) {
    return note ? [index] : [];
  }

  const found = [...visibleNotes(model, track, note.at - slack, note.at + slack)].filter(
    each => Math.abs(notes[each]!.at - note.at) <= slack,
  );
  if (!found.includes(index)) {
    found.push(index);
  }
  return found.sort((a, b) => notes[b]!.key - notes[a]!.key || a - b);
}
