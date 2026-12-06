import { BLANK, type Code, parseLine } from "./mmlLines";
import { RunEdit } from "./RunEdit";
import { certain, timelineOf } from "./runTimeline";
import { ScoreFlow } from "./ScoreFlow";
import { ScoreTiming } from "./ScoreTiming";
import type { Piece, Run, RunFacts, ScoreFacts } from "./scoreEditTypes";
import {
  EXPRESSION_LENGTH,
  NO_EDITABLE_SECTION,
  NOTE_ABSENT,
  NOTE_NOT_FOUND,
  noTrackTiming,
  POSITION_AFTER_SECTION,
  POSITION_BEFORE_START,
  RANDOM_LENGTH,
  SURROUNDING_TIMING,
  uncounted,
  VARIABLE_LENGTH,
  WAIT_UNKNOWN,
} from "./scoreEditWords";

interface PlayingCodeSection {
  facts: RunFacts;
  offset: number;
  start: number;
  rank: number;
  plays: number;
}

/** Parsed source and played facts shared by one edit plan. */
export class ScoreSource {
  private readonly timing = new ScoreTiming(this);

  readonly flow = new ScoreFlow(this);

  readonly text: string;

  readonly lines: string[];

  readonly dialect: string;

  readonly starts: number[];

  private readonly codes: (Code | undefined)[] = [];

  readonly facts: ScoreFacts;

  private readonly noteLines = new Map<number, number[]>();

  readonly markLines = new Map<number, number[]>();

  private transposes: boolean | null = null;

  constructor(text: string, facts: ScoreFacts, dialect = "Wii") {
    this.text = text;
    this.facts = facts;
    this.dialect = dialect;
    this.lines = text.split("\n");
    this.starts = [];
    let at = 0;
    for (const line of this.lines) {
      this.starts.push(at);
      at += line.length + 1;
    }
    facts.notes.forEach((note, index) => {
      if (note.line < 1) {
        return;
      }

      const list = this.noteLines.get(note.line);
      if (list) {
        list.push(index);
      } else {
        this.noteLines.set(note.line, [index]);
      }
    });
    facts.marks.forEach((mark, index) => {
      if (mark.line < 1) {
        return;
      }

      const list = this.markLines.get(mark.line);
      if (list) {
        list.push(index);
      } else {
        this.markLines.set(mark.line, [index]);
      }
    });
  }

  /** The parsed command of a 1-based line. */
  code(line: number): Code {
    if (line < 1 || line > this.lines.length) {
      return BLANK;
    }

    return (this.codes[line] ??= parseLine(this.lines[line - 1]!));
  }

  /** The indices in facts.notes of the notes a line plays, one per play. */
  notesOf(line: number): readonly number[] {
    return this.noteLines.get(line) ?? [];
  }

  runOf(line: number): Run {
    let first = line;
    if (this.code(line).kind !== "label") {
      for (first = line - 1; first >= 1; first--) {
        const kind = this.code(first).kind;
        if (kind === "cut") {
          first++;
          break;
        }
        if (kind === "label") {
          break;
        }
      }
      first = Math.max(1, first);
    }
    let last = line;
    if (this.code(line).kind !== "cut") {
      for (last = line + 1; last <= this.lines.length; last++) {
        const kind = this.code(last).kind;
        if (kind === "label") {
          last--;
          break;
        }
        if (kind === "cut") {
          break;
        }
      }
      last = Math.min(this.lines.length, last);
    }
    return { first, last, cut: this.code(last).kind === "cut" ? last : null };
  }

  pieces(run: Run): Piece[] {
    const pieces: Piece[] = [];
    for (let line = run.first; line <= run.last; line++) {
      pieces.push({
        line,
        text: this.lines[line - 1]!,
        code: this.code(line),
      });
    }
    return pieces;
  }

  /** How often a line's notes play, and on which tracks. */
  plays(line: number): { count: number; tracks: number[] } {
    const notes = this.notesOf(line);
    return {
      count: notes.length,
      tracks: [...new Set(notes.map(index => this.facts.notes[index]!.track))].sort((a, b) => a - b),
    };
  }

  /**
   * Whether a line's notes can be moved, resized or deleted. Each is true or
   * the reason why not.
   */
  can(line: number): {
    time: true | string;
    length: true | string;
    remove: true | string;
  } {
    const code = this.code(line);
    if (code.kind !== "note") {
      const no = NOTE_NOT_FOUND;
      return { time: no, length: no, remove: no };
    }
    const facts = this.timing.runFacts(this.runOf(line));
    const length =
      code.value === "r"
        ? RANDOM_LENGTH
        : code.value === "v"
          ? VARIABLE_LENGTH
          : code.length === null
            ? EXPRESSION_LENGTH
            : true;
    if (typeof facts === "string") {
      return { time: facts, length: length === true ? facts : length, remove: facts };
    }

    const edit = new RunEdit(this, facts);
    const index = edit.indexOf(line);
    const state = edit.timeline().state[index] ?? null;
    if (state === null) {
      return {
        time: WAIT_UNKNOWN,
        length: length === true ? WAIT_UNKNOWN : length,
        remove: WAIT_UNKNOWN,
      };
    }
    const timed = edit.timeline().at[index] === null ? SURROUNDING_TIMING : true;
    const nowait = state && !certain(code) ? uncounted(code) : true;
    const observed = facts.tracks.size ? true : NOTE_ABSENT;
    const time = observed !== true ? observed : timed !== true ? timed : nowait;
    return {
      time,
      length: length !== true ? length : observed !== true ? observed : nowait,
      remove: observed !== true ? observed : nowait,
    };
  }

  /**
   * The places in the source that a track plays at a tick, or the reason
   * there are none.
   *
   * A place is a run's facts, the offset into the run in ticks and the tick
   * at which this play of the run starts.
   *
   * At a run boundary the run that plays fewest times comes first. A note there
   * plays every time its run does.
   */
  places(
    track: number,
    tick: number,
  ):
    | {
        facts: RunFacts;
        offset: number;
        start: number;
      }[]
    | string {
    if (tick < 0) {
      return POSITION_BEFORE_START;
    }

    const sorted = this.timing.trackFacts(track).sorted;
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid]!.tick <= tick) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const around = new Set<number>();
    for (const at of [sorted[lo - 1]?.tick, sorted[lo]?.tick]) {
      if (at !== undefined) {
        for (const each of sorted) {
          if (each.tick === at) {
            around.add(each.line);
          }
        }
      }
    }
    if (!around.size) {
      return noTrackTiming(track);
    }

    const found: PlayingCodeSection[] = [];
    let why = "";
    let uncertain = false;
    const seen = new Set<number>();
    for (const line of around) {
      const run = this.runOf(line);
      if (seen.has(run.first)) {
        continue;
      }

      seen.add(run.first);
      const facts = this.timing.runFacts(run);
      if (typeof facts === "string") {
        why = facts;
        continue;
      }
      const timeline = timelineOf(this.pieces(run), facts.entry);
      const at = timeline.at[line - run.first];
      const ticks = this.timing.trackFacts(track).byLine.get(line);
      if (at === null || at === undefined || !ticks) {
        uncertain = true;
        continue;
      }
      if (timeline.end === null) {
        uncertain = true;
      }
      const known = timeline.end ?? Math.max(...timeline.at.filter((each): each is number => each !== null));
      const plays = [...facts.tracks.values()].reduce((sum, starts) => sum + starts.length, 0);
      for (const observed of ticks) {
        const start = observed - at;
        const offset = tick - start;
        if (offset < 0 || offset > known) {
          continue;
        }

        found.push({ facts, offset, start, rank: offset > 0 && offset < known ? 0 : offset === 0 ? 1 : 2, plays });
        break;
      }
    }

    // The tick lies after the last thing known of the track. The track's code
    // has ended there or gone where Pysar can't follow.
    if (!found.length && sorted[lo] === undefined && !why && !uncertain) {
      return POSITION_AFTER_SECTION;
    }

    if (!found.length) {
      return why || NO_EDITABLE_SECTION;
    }

    found.sort((a, b) => Number(a.rank > 0) - Number(b.rank > 0) || a.plays - b.plays || a.rank - b.rank);
    return found.map(({ facts, offset, start }) => ({ facts, offset, start }));
  }

  hasTranspose(): boolean {
    if (this.transposes === null) {
      this.transposes = false;
      for (let line = 1; line <= this.lines.length; line++) {
        if (this.code(line).transpose !== undefined) {
          this.transposes = true;
          break;
        }
      }
    }
    return this.transposes;
  }

  /** @internal */
  factsOf(run: Run) {
    return this.timing.runFacts(run);
  }

  /** @internal */
  piecesOf(run: Run) {
    return this.pieces(run);
  }

  /** @internal */
  noteFacts() {
    return this.facts.notes;
  }

  /**
   * The tick at which the pass ends, or null when every note is heard.
   *
   * @internal
   */
  passEnd() {
    return this.facts.until ?? null;
  }

  /** @internal */
  lineStart(line: number) {
    return this.starts[line - 1]!;
  }
}
