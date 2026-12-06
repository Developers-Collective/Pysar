import { sameTimeline, timelineOf } from "./runTimeline";
import type { ScoreSource } from "./ScoreSource";
import type { Inference, Run, RunFacts, Timeline } from "./scoreEditTypes";
import {
  FOLLOW,
  PENDING,
  SCORE_NOTEWAIT_MISMATCH,
  TRACK_CONTROL_FLOW,
  TRACK_NOTEWAIT_MISMATCH,
} from "./scoreEditWords";

interface TrackTimingIndex {
  byLine: Map<number, number[]>;
  sorted: { tick: number; line: number }[];
}

// Score note edits as exact MML text changes. Pure: takes the text and what its
// score played. That's each heard note's track/tick/key/line plus the flow and
// tempo marks. Returns the text changes and what the score will show, or a
// refusal with a reason. Nothing is guessed. Anything Pysar can't do exactly is
// refused. Lines are parsed by mmlLines.ts.
//
// Time: a track's code runs until a wait, and "wait n" waits n ticks. While
// notewait is on (notewait_on or note_wait 1, the default when a track starts)
// a note also waits its length. A length-0 note then waits until the track's
// notes end. A note of random length waits an unknown time. So does a note
// that an _if may skip. Ties and monophonic tracks join notes without taking
// time.
//
// A run is code that runs straight through. It starts at a label (other code
// may jump there) or after a command that leaves. Leaving commands are
// jump/call/ret/fin/loop_start/loop_end, uncountable waits and raw bytes. It
// ends at the next such point. Within a run each command starts at a fixed tick
// offset, given the notewait state at the run's start (its entry). Switches
// inside the run take over from there. The tick of each score note and mark in
// a run is the tick at which that play of the run started, plus the command's
// offset. The entry is whichever state agrees with the score. With the wrong
// entry, the notes of one play (a chord, say) point to different start ticks.
// A run that agrees with neither state isn't edited.
//
// Every edit keeps all other commands at their times by moving ticks between
// the waits around a note. "wait 24" becomes "wait 10", the note and "wait 14".
// verify() checks this. A line that plays many times (subroutine, loop or
// shared track code) changes at every play. The outcome lists every play.

/** Infers the notewait state of each run and caches the run's start ticks. */
export class ScoreTiming {
  private readonly owner: ScoreSource;
  constructor(owner: ScoreSource) {
    this.owner = owner;
  }

  private readonly byTrack = new Map<number, TrackTimingIndex>();

  private readonly runCache = new Map<number, RunFacts | string>();

  private depth = 0;

  private budget = 0;

  private tainted = false;

  /** A track's note and mark ticks by line, plus all of them in time order. */
  trackFacts(track: number) {
    let found = this.byTrack.get(track);
    if (found) {
      return found;
    }

    const byLine = new Map<number, Set<number>>();
    const add = (line: number, tick: number) => {
      const set = byLine.get(line);
      if (set) {
        set.add(tick);
      } else {
        byLine.set(line, new Set([tick]));
      }
    };
    for (const note of this.owner.facts.notes) {
      if (note.track !== track || note.line < 1) {
        continue;
      }

      const code = this.owner.code(note.line);

      // Skip _if notes. They're heard only on some plays of their run.
      if (code.kind === "note" && !code.conditional) {
        add(note.line, note.tick);
      }
    }
    for (const mark of this.owner.facts.marks) {
      if (mark.track !== track || mark.line < 1) {
        continue;
      }

      const kind = this.owner.code(mark.line).kind;
      if (
        mark.kind === "label"
          ? kind === "label"
          : mark.kind === "opentrack"
            ? kind === "label"
            : kind === "cut" || kind === "other"
      ) {
        add(mark.line, mark.tick);
      }
    }
    const lines = new Map<number, number[]>();
    const sorted: { tick: number; line: number }[] = [];
    for (const [line, ticks] of byLine) {
      const list = [...ticks].sort((a, b) => a - b);
      lines.set(line, list);
      for (const tick of list) {
        sorted.push({ tick, line });
      }
    }
    sorted.sort((a, b) => a.tick - b.tick || a.line - b.line);
    found = { byLine: lines, sorted };
    this.byTrack.set(track, found);
    return found;
  }

  /**
   * Infers a run's entry notewait state from the score, and its start ticks on
   * a track.
   */
  private infer(run: Run, track: number): Inference | string {
    const facts = this.trackFacts(track).byLine;
    const pieces = this.owner.pieces(run);
    const fit = (timeline: Timeline) => {
      const votes = new Set<number>();
      let most = 0;
      let used = 0;
      pieces.forEach((piece, i) => {
        const ticks = facts.get(piece.line!);
        const at = timeline.at[i];
        if (!ticks || at === null || at === undefined) {
          return;
        }

        used++;
        most = Math.max(most, ticks.length);
        for (const tick of ticks) {
          votes.add(tick - at);
        }
      });
      return { ok: used > 0 && votes.size === most, used, starts: [...votes].sort((a, b) => a - b) };
    };
    const on = timelineOf(pieces, true);
    const off = timelineOf(pieces, false);
    const same = sameTimeline(on, off);
    const a = fit(on);
    const b = fit(off);
    if (!a.used && !b.used) {
      return { entry: null, same, starts: [], observed: false };
    }

    if (same) {
      return a.ok
        ? {
            entry: null,
            same,
            starts: a.starts,
            observed: true,
          }
        : TRACK_CONTROL_FLOW(track);
    }

    if (a.ok && !b.ok) {
      return { entry: true, same, starts: a.starts, observed: true };
    }

    if (b.ok && !a.ok) {
      return { entry: false, same, starts: b.starts, observed: true };
    }

    if (a.ok && b.ok) {
      return {
        entry: null,
        same,
        starts: a.starts.join() === b.starts.join() ? a.starts : [],
        observed: true,
      };
    }
    return TRACK_CONTROL_FLOW(track);
  }

  /** A run's entry state and start ticks per track. Cached. */
  runFacts(run: Run): RunFacts | string {
    const cached = this.runCache.get(run.first);
    if (cached === PENDING) {
      this.tainted = true;
      return FOLLOW;
    }
    if (cached !== undefined) {
      return cached;
    }

    // Recurses into the code leading here. A run requested while being computed
    // (a loop) is unknown at that point. Results that depended on it are
    // tainted and not cached. They get recomputed on their own. One top-level
    // call follows at most 4,000 runs. More is refused as control flow that
    // Pysar can't follow.
    if (this.depth === 0) {
      this.budget = 4000;
    }
    if (--this.budget < 0) {
      this.tainted = true;
      return FOLLOW;
    }
    const outer = this.tainted;
    this.tainted = false;
    this.depth++;
    this.runCache.set(run.first, PENDING);
    const result = this.workOut(run);
    this.depth--;
    const tainted = this.tainted;
    this.tainted = outer || tainted;
    if (tainted && this.depth > 0) {
      this.runCache.delete(run.first);
    } else {
      this.runCache.set(run.first, result);
    }
    return result;
  }

  private workOut(run: Run): RunFacts | string {
    const tracks = new Set<number>();
    for (let line = run.first; line <= run.last; line++) {
      for (const index of this.owner.notesOf(line)) {
        tracks.add(this.owner.facts.notes[index]!.track);
      }
      for (const index of this.owner.markLines.get(line) ?? []) {
        tracks.add(this.owner.facts.marks[index]!.track);
      }
    }
    const starts = new Map<number, number[]>();
    const pieces = this.owner.pieces(run);
    const same = sameTimeline(timelineOf(pieces, true), timelineOf(pieces, false));
    let entry: boolean | null | undefined;
    let unknown = false;
    let result: RunFacts | string | null = null;
    for (const track of [...tracks].sort((a, b) => a - b)) {
      const inferred = this.infer(run, track);
      if (typeof inferred === "string") {
        result = inferred;
        break;
      }
      if (!inferred.observed) {
        continue;
      }

      starts.set(track, inferred.starts);
      if (inferred.entry === null) {
        if (!inferred.same) {
          unknown = true;
        }
        continue;
      }
      if (entry !== undefined && entry !== null && entry !== inferred.entry) {
        result = TRACK_NOTEWAIT_MISMATCH;
        break;
      }
      entry = inferred.entry;
    }
    if (result === null) {
      // The state that the preceding code leaves must agree with the score.
      // Where the score can't tell, that state decides.
      const known = this.staticEntry(run);
      const scored = unknown ? null : (entry ?? null);
      if (known !== null && scored !== null && known !== scored) {
        result = SCORE_NOTEWAIT_MISMATCH;
      } else {
        entry = scored ?? known;
      }
      if (known !== null) {
        unknown = false;
      }
    }
    return result ?? { run, entry: unknown ? null : (entry ?? null), same, tracks: starts };
  }

  /**
   * A run's entry state, worked out from the code that leads into the run.
   *
   * A run that starts at a label gets labelEntry(). Any other run gets the
   * state after the previous line when that line is one of these: a call
   * whose target never switches, an uncountable wait, a conditional jump or a
   * loop boundary whose body never switches. Otherwise the state is null.
   */
  private staticEntry(run: Run): boolean | null {
    const before = run.first - 1;
    if (this.owner.code(run.first).kind === "label") {
      return this.labelEntry(run);
    }

    if (before < 1) {
      return null;
    }

    const cut = this.owner.code(before);
    if (cut.kind !== "cut") {
      return null;
    }

    if (cut.cut === "call") {
      const target = this.owner.flow.resolve(this.owner.flow.argument(before, 0), before);
      if (target === null || this.owner.flow.switchesFrom([target])) {
        return null;
      }
    } else if (cut.cut === "jump") {
      if (!cut.conditional) {
        return null;
      }
    } else if (cut.cut === "loop_start" || cut.cut === "loop_end") {
      if (this.owner.flow.loopSwitches(before)) {
        return null;
      }
    } else if (cut.cut !== "wait") {
      return null;
    }

    const previous = this.owner.runOf(before);
    const facts = this.runFacts(previous);
    if (typeof facts === "string") {
      return null;
    }

    return timelineOf(this.owner.pieces(previous), facts.entry).last;
  }

  /**
   * A label's entry state when every way into the label agrees on one.
   * Otherwise null.
   *
   * One way in is falling through from the line before the label. That way
   * doesn't count when the line always jumps, returns or finishes. The jumps
   * and calls that target the label are ways in too. A track that starts at
   * the label begins with notewait on. A jump from inside the label's own run
   * counts only when its state doesn't depend on the entry.
   */
  private labelEntry(run: Run): boolean | null {
    const states = new Set<boolean>();
    let before = run.first - 1;
    while (before >= 1 && this.owner.code(before).kind === "blank") {
      before--;
    }
    if (before >= 1) {
      const code = this.owner.code(before);
      if (
        !(code.kind === "cut" && !code.conditional && (code.cut === "jump" || code.cut === "ret" || code.cut === "fin"))
      ) {
        const state = this.stateAfter(before);
        if (state === null) {
          return null;
        }

        states.add(state);
      }
    }
    if (
      (this.owner.markLines.get(run.first) ?? []).some(index => this.owner.facts.marks[index]!.kind === "opentrack")
    ) {
      states.add(true);
    }
    for (const line of this.owner.flow.references().get(run.first) ?? []) {
      if (this.owner.code(line).opens) {
        states.add(true);
        continue;
      }
      if (line >= run.first && line <= run.last) {
        const own = timelineOf(this.owner.pieces(run), null).state[line - run.first];
        if (own !== null && own !== undefined) {
          states.add(own);
        }
        continue;
      }
      const state = this.stateAfter(line);
      if (state === null) {
        return null;
      }

      states.add(state);
    }
    return states.size === 1 ? [...states][0]! : null;
  }

  /** The notewait state after a line has run. */
  private stateAfter(line: number): boolean | null {
    const run = this.owner.runOf(line);
    const facts = this.runFacts(run);
    if (typeof facts === "string") {
      return null;
    }

    const pieces = this.owner.pieces(run).slice(0, line - run.first + 1);
    return timelineOf(pieces, facts.entry).last;
  }
}
