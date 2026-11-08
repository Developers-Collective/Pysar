// Score note edits as exact MML text changes. Pure: takes the text and what its score played.
// That's each heard note's track/tick/key/line plus the flow and tempo marks. Returns the text changes and what the score will show, or a refusal with a reason. Nothing is guessed.
// Anything Pysar can't do exactly is refused. Lines are parsed by mmlLines.ts.
//
// Time: a track's code runs until a wait, and "wait n" waits n ticks. While notewait is on
// (notewait_on or note_wait 1, the default when a track starts) a note also waits its length.
// A length-0 note then waits until the track's notes end. A random-length note or one an _if may
// skip waits an unknown time. Ties and monophonic tracks join notes without taking time.
//
// A run is code that runs straight through. It starts at a label (other code may jump there) or
// after a command that leaves. Leaving commands are jump/call/ret/fin/loop_start/loop_end,
// uncountable waits and raw bytes. It ends at the next such point. Within a run each command starts at a fixed tick
// offset, given the notewait state at the run's start (its entry). Switches inside the run take
// over from there. Every score note and mark in a run is an instance start plus its offset. The
// entry is whichever state agrees with the score. With the wrong one, notes of one instance (a
// chord, say) imply different starts. A run that agrees with neither state isn't edited.
//
// Every edit keeps all other commands at their times by moving ticks between the waits around a
// note. "wait 24" becomes "wait 10", the note and "wait 14". verify() checks this. A line that
// plays many times (subroutine, loop or shared track code) changes at every play. The outcome
// lists every play.

import { plural } from '../../../common';
import { BLANK, COMMENT, indentOf, MAX_KEY, MAX_LENGTH, MAX_VELOCITY, noteName, parseLine, transposeLine, withArgument, type Code } from './mmlLines';

export interface FactNote { track: number; tick: number; key: number; velocity: number; line: number }
export interface FactMark { track: number; tick: number; line: number; kind: string }
/** A score's notes and marks by text line (0 when unknown).

    until is the tick the pass ends at. Notes from there on aren't heard. null or absent means all are. */
export interface ScoreFacts { notes: readonly FactNote[]; marks: readonly FactMark[]; truncated?: boolean; until?: number | null }

export type Refusal = { ok: false; reason: string };
/** What happens to a line's notes: their new line (null when deleted), tick and semitone shift,
    and the resulting written velocity and length. */
export interface LineOutcome { line: number; to: number | null; delta: number; semitones?: number; velocity?: number; length?: number }
/** A new note, one entry per time it plays. */
export interface AddedNote { track: number; tick: number; key: number; velocity: number; length: number | null; line: number }
export interface Plan {
  ok: true;
  changes: { from: number; to: number; insert: string }[];
  text: string;
  /** Lines whose notes change, numbered in the old text. */
  lines: LineOutcome[];
  /** New notes at every play, numbered in the new text. */
  added: AddedNote[];
  summary: string;
  /** Commands inserted by placeLine() (new text lines) and how often each plays in the pass. */
  placed?: { line: number; plays: number }[];
}
export type Outcome = Plan | Refusal;
const refuse = (reason: string): Refusal => ({ ok: false, reason });

interface Run { first: number; last: number; cut: number | null }
interface Timeline { at: (number | null)[]; state: (boolean | null)[]; end: number | null; last: boolean | null }
interface Inference { entry: boolean | null; same: boolean; starts: number[]; observed: boolean }
interface RunFacts { run: Run; entry: boolean | null; same: boolean; tracks: Map<number, number[]> }

interface Piece {
  line: number | null; text: string; code: Code;
  removed?: boolean; added?: boolean; edited?: boolean;
  /** Intended start offset of an added note. */
  intended?: number;
  /** Edit-assigned id for finding its line afterwards. */
  tag?: number;
}

const certain = (code: Code) => !code.conditional && !code.value && code.length !== null && code.length !== undefined && code.length > 0;
/** Ticks a command waits given the notewait state. null when unknown. */
function advance(code: Code, state: boolean | null): number | null {
  if (code.kind === 'wait') return code.ticks!;
  if (code.kind !== 'note' || state === false) return 0;
  return state === true && certain(code) ? code.length! : null;
}
function timelineOf(pieces: readonly Piece[], entry: boolean | null): Timeline {
  const at: (number | null)[] = [], state: (boolean | null)[] = [];
  let now: number | null = 0, waits = entry;
  for (const piece of pieces) {
    at.push(now); state.push(waits);
    if (piece.removed) continue;
    if (piece.code.kind === 'switch') waits = piece.code.on!;
    const ticks = advance(piece.code, waits);
    now = now === null || ticks === null ? null : now + ticks;
  }
  return { at, state, end: now, last: waits };
}
const sameTimeline = (a: Timeline, b: Timeline) => a.end === b.end && a.at.every((at, i) => at === b.at[i]);

const WAIT_UNKNOWN = 'Note-wait state is unknown (notewait). Edit it in the code.';
const FOLLOW = 'Control flow is unsupported here. Edit it in the code.';
const PENDING = '\u0000pending';
/** Why a note's wait can't be counted while notewait is on. */
const uncounted = (code: Code) => code.conditional ? 'Conditional note timing (_if, notewait_on). Edit it in the code.'
  : code.length === 0 ? 'Waits for notes to end (notewait_on, length 0). Edit it in the code.' : 'Wait length is unknown. Edit it in the code.';

/** Plans note edits for one text and the score it produced. */
export class ScoreEditor {
  readonly text: string;
  readonly lines: string[];
  readonly dialect: string;
  private readonly starts: number[];
  private readonly codes: (Code | undefined)[] = [];
  private readonly facts: ScoreFacts;
  private readonly byTrack = new Map<number, { byLine: Map<number, number[]>; sorted: { tick: number; line: number }[] }>();
  private readonly noteLines = new Map<number, number[]>();
  private readonly markLines = new Map<number, number[]>();
  private readonly runCache = new Map<number, RunFacts | string>();
  private labels: { stored: Map<string, number>; local: Map<string, Map<string, number>>; scopes: string[] } | null = null;
  private referenceLines: Map<number, number[]> | null = null;
  private depth = 0;
  private budget = 0;
  private tainted = false;
  private transposes: boolean | null = null;

  constructor(text: string, facts: ScoreFacts, dialect = 'Wii') {
    this.text = text; this.facts = facts; this.dialect = dialect;
    this.lines = text.split('\n');
    this.starts = [];
    let at = 0;
    for (const line of this.lines) { this.starts.push(at); at += line.length + 1; }
    facts.notes.forEach((note, index) => {
      if (note.line < 1) return;
      const list = this.noteLines.get(note.line);
      if (list) list.push(index); else this.noteLines.set(note.line, [index]);
    });
    facts.marks.forEach((mark, index) => {
      if (mark.line < 1) return;
      const list = this.markLines.get(mark.line);
      if (list) list.push(index); else this.markLines.set(mark.line, [index]);
    });
  }

  /** The parsed command of a 1-based line. */
  code(line: number): Code {
    if (line < 1 || line > this.lines.length) return BLANK;
    return this.codes[line] ??= parseLine(this.lines[line - 1]!);
  }
  /** Score note indices for a line. */
  notesOf(line: number): readonly number[] { return this.noteLines.get(line) ?? []; }

  runOf(line: number): Run {
    let first = line;
    if (this.code(line).kind !== 'label') {
      for (first = line - 1; first >= 1; first--) {
        const kind = this.code(first).kind;
        if (kind === 'cut') { first++; break; }
        if (kind === 'label') break;
      }
      first = Math.max(1, first);
    }
    let last = line;
    if (this.code(line).kind !== 'cut') {
      for (last = line + 1; last <= this.lines.length; last++) {
        const kind = this.code(last).kind;
        if (kind === 'label') { last--; break; }
        if (kind === 'cut') break;
      }
      last = Math.min(this.lines.length, last);
    }
    return { first, last, cut: this.code(last).kind === 'cut' ? last : null };
  }

  /** A track's note and mark ticks by line, plus all of them in time order. */
  private trackFacts(track: number) {
    let found = this.byTrack.get(track);
    if (found) return found;
    const byLine = new Map<number, Set<number>>();
    const add = (line: number, tick: number) => { const set = byLine.get(line); if (set) set.add(tick); else byLine.set(line, new Set([tick])); };
    for (const note of this.facts.notes) {
      if (note.track !== track || note.line < 1) continue;
      const code = this.code(note.line);
      // Skip _if notes. They're heard only on some plays of their run.
      if (code.kind === 'note' && !code.conditional) add(note.line, note.tick);
    }
    for (const mark of this.facts.marks) {
      if (mark.track !== track || mark.line < 1) continue;
      const kind = this.code(mark.line).kind;
      if (mark.kind === 'label' ? kind === 'label' : mark.kind === 'opentrack' ? kind === 'label' : kind === 'cut' || kind === 'other') add(mark.line, mark.tick);
    }
    const lines = new Map<number, number[]>(), sorted: { tick: number; line: number }[] = [];
    for (const [line, ticks] of byLine) {
      const list = [...ticks].sort((a, b) => a - b);
      lines.set(line, list);
      for (const tick of list) sorted.push({ tick, line });
    }
    sorted.sort((a, b) => a.tick - b.tick || a.line - b.line);
    found = { byLine: lines, sorted };
    this.byTrack.set(track, found);
    return found;
  }

  private pieces(run: Run): Piece[] {
    const pieces: Piece[] = [];
    for (let line = run.first; line <= run.last; line++) pieces.push({ line, text: this.lines[line - 1]!, code: this.code(line) });
    return pieces;
  }

  /** Infers a run's entry notewait state from the score, and its start ticks on a track. */
  private infer(run: Run, track: number): Inference | string {
    const facts = this.trackFacts(track).byLine;
    const pieces = this.pieces(run);
    const fit = (timeline: Timeline) => {
      const votes = new Set<number>();
      let most = 0, used = 0;
      pieces.forEach((piece, i) => {
        const ticks = facts.get(piece.line!), at = timeline.at[i];
        if (!ticks || at === null || at === undefined) return;
        used++;
        most = Math.max(most, ticks.length);
        for (const tick of ticks) votes.add(tick - at);
      });
      return { ok: used > 0 && votes.size === most, used, starts: [...votes].sort((a, b) => a - b) };
    };
    const on = timelineOf(pieces, true), off = timelineOf(pieces, false);
    const same = sameTimeline(on, off);
    const a = fit(on), b = fit(off);
    if (!a.used && !b.used) return { entry: null, same, starts: [], observed: false };
    if (same) return a.ok ? { entry: null, same, starts: a.starts, observed: true } : `Track ${track} has unsupported control flow here. Edit it in the code.`;
    if (a.ok && !b.ok) return { entry: true, same, starts: a.starts, observed: true };
    if (b.ok && !a.ok) return { entry: false, same, starts: b.starts, observed: true };
    if (a.ok && b.ok) return { entry: null, same, starts: a.starts.join() === b.starts.join() ? a.starts : [], observed: true };
    return `Track ${track} has unsupported control flow here. Edit it in the code.`;
  }

  /** A run's entry state and start ticks per track. Cached. */
  private runFacts(run: Run): RunFacts | string {
    const cached = this.runCache.get(run.first);
    if (cached === PENDING) { this.tainted = true; return FOLLOW; }
    if (cached !== undefined) return cached;
    // Recurses into the code leading here. A run requested while being computed (a loop) is
    // unknown at that point. Results that depended on it are tainted and not cached. They get
    // recomputed on their own.
    if (this.depth === 0) this.budget = 4000;
    if (--this.budget < 0) { this.tainted = true; return FOLLOW; }
    const outer = this.tainted;
    this.tainted = false;
    this.depth++;
    this.runCache.set(run.first, PENDING);
    const result = this.workOut(run);
    this.depth--;
    const tainted = this.tainted;
    this.tainted = outer || tainted;
    if (tainted && this.depth > 0) this.runCache.delete(run.first);
    else this.runCache.set(run.first, result);
    return result;
  }

  private workOut(run: Run): RunFacts | string {
    const tracks = new Set<number>();
    for (let line = run.first; line <= run.last; line++) {
      for (const index of this.notesOf(line)) tracks.add(this.facts.notes[index]!.track);
      for (const index of this.markLines.get(line) ?? []) tracks.add(this.facts.marks[index]!.track);
    }
    const starts = new Map<number, number[]>();
    const pieces = this.pieces(run);
    const same = sameTimeline(timelineOf(pieces, true), timelineOf(pieces, false));
    let entry: boolean | null | undefined, unknown = false;
    let result: RunFacts | string | null = null;
    for (const track of [...tracks].sort((a, b) => a - b)) {
      const inferred = this.infer(run, track);
      if (typeof inferred === 'string') { result = inferred; break; }
      if (!inferred.observed) continue;
      starts.set(track, inferred.starts);
      if (inferred.entry === null) { if (!inferred.same) unknown = true; continue; }
      if (entry !== undefined && entry !== null && entry !== inferred.entry) { result = 'Tracks use different note-wait settings. Edit it in the code.'; break; }
      entry = inferred.entry;
    }
    if (result === null) {
      // The preceding code's state must agree with the score. Where the score can't tell it decides.
      const known = this.staticEntry(run);
      const scored = unknown ? null : entry ?? null;
      if (known !== null && scored !== null && known !== scored) result = 'Note-wait settings differ between score and code. Edit it in the code.';
      else entry = scored ?? known;
      if (known !== null) unknown = false;
    }
    return result ?? { run, entry: unknown ? null : entry ?? null, same, tracks: starts };
  }

  /** A run's entry state derived from the code leading into it.

      Labels use labelEntry(). Otherwise it's the state after the previous line when that is a
      call whose target never switches, an uncountable wait, a conditional jump, or a loop
      boundary whose body never switches. */
  private staticEntry(run: Run): boolean | null {
    const before = run.first - 1;
    if (this.code(run.first).kind === 'label') return this.labelEntry(run);
    if (before < 1) return null;
    const cut = this.code(before);
    if (cut.kind !== 'cut') return null;
    if (cut.cut === 'call') {
      const target = this.resolve(this.argument(before, 0), before);
      if (target === null || this.switchesFrom([target])) return null;
    } else if (cut.cut === 'jump') {
      if (!cut.conditional) return null;
    } else if (cut.cut === 'loop_start' || cut.cut === 'loop_end') {
      if (this.loopSwitches(before)) return null;
    } else if (cut.cut !== 'wait') return null;
    const previous = this.runOf(before);
    const facts = this.runFacts(previous);
    if (typeof facts === 'string') return null;
    return timelineOf(this.pieces(previous), facts.entry).last;
  }

  /** A label's entry state, if every way into it agrees.

      Ways in: falling through from the line before (unless jump, ret or fin), jumps and calls to
      it, and tracks starting there (notewait is on at track start). A jump from its own run
      agrees with either state. */
  private labelEntry(run: Run): boolean | null {
    const states = new Set<boolean>();
    let before = run.first - 1;
    while (before >= 1 && this.code(before).kind === 'blank') before--;
    if (before >= 1) {
      const code = this.code(before);
      if (!(code.kind === 'cut' && !code.conditional && (code.cut === 'jump' || code.cut === 'ret' || code.cut === 'fin'))) {
        const state = this.stateAfter(before);
        if (state === null) return null;
        states.add(state);
      }
    }
    if ((this.markLines.get(run.first) ?? []).some(index => this.facts.marks[index]!.kind === 'opentrack')) states.add(true);
    for (const line of this.references().get(run.first) ?? []) {
      if (this.code(line).opens) { states.add(true); continue; }
      if (line >= run.first && line <= run.last) {
        const own = timelineOf(this.pieces(run), null).state[line - run.first];
        if (own !== null && own !== undefined) states.add(own);
        continue;
      }
      const state = this.stateAfter(line);
      if (state === null) return null;
      states.add(state);
    }
    return states.size === 1 ? [...states][0]! : null;
  }

  /** The notewait state after a line has run. */
  private stateAfter(line: number): boolean | null {
    const run = this.runOf(line);
    const facts = this.runFacts(run);
    if (typeof facts === 'string') return null;
    const pieces = this.pieces(run).slice(0, line - run.first + 1);
    return timelineOf(pieces, facts.entry).last;
  }

  /** Label line to the lines of jumps, calls and open_tracks targeting it. */
  private references(): Map<number, number[]> {
    if (!this.referenceLines) {
      this.referenceLines = new Map();
      for (let line = 1; line <= this.lines.length; line++) {
        const code = this.code(line);
        const target = code.opens ? this.argument(line, 1) : code.cut === 'jump' || code.cut === 'call' ? this.argument(line, 0) : null;
        if (target === null) continue;
        const at = this.resolve(target, line);
        if (at === null) continue;
        const list = this.referenceLines.get(at);
        if (list) list.push(line); else this.referenceLines.set(at, [line]);
      }
    }
    return this.referenceLines;
  }

  /** Whether a loop body or anything it calls switches notewait. */
  private loopSwitches(line: number): boolean {
    const step = this.code(line).cut === 'loop_start' ? 1 : -1;
    const calls: number[] = [];
    for (let at = line + step; at >= 1 && at <= this.lines.length; at += step) {
      const code = this.code(at);
      if (code.kind === 'switch' || code.cut === 'switch' || code.kind === 'label') return true;
      if (code.cut === (step > 0 ? 'loop_end' : 'loop_start')) return calls.length ? this.switchesFrom(calls) : false;
      if (code.cut === 'call') { const target = this.resolve(this.argument(at, 0), at); if (target === null) return true; calls.push(target); }
      else if (code.kind === 'cut' && code.cut !== 'wait') return true;
    }
    return true;
  }

  /** Whether code from these lines on switches notewait, following jumps and calls up to ret or fin. */
  private switchesFrom(starts: number[]): boolean {
    const seen = new Set<number>(), queue = [...starts];
    let budget = 50_000;
    while (queue.length) {
      for (let line = queue.pop()!; line <= this.lines.length; line++) {
        if (seen.has(line)) break;
        seen.add(line);
        if (--budget < 0) return true;
        const code = this.code(line);
        if (code.kind === 'switch' || code.cut === 'switch') return true;
        if (code.kind !== 'cut') continue;
        if (code.cut === 'jump' || code.cut === 'call') {
          const target = this.resolve(this.argument(line, 0), line);
          if (target === null) return true;
          queue.push(target);
          if (code.cut === 'jump' && !code.conditional) break;
        } else if (code.cut === 'ret' || code.cut === 'fin') {
          if (!code.conditional) break;
        } else if (code.cut !== 'loop_start' && code.cut !== 'loop_end' && code.cut !== 'wait') return true;
      }
    }
    return false;
  }

  private argument(line: number, index: number): string {
    const range = this.code(line).args?.[index];
    return range ? this.lines[line - 1]!.slice(range[0], range[1]) : '';
  }

  /** Resolves a jump target to its label line, like pysar_core's _find (sequence/mml/reading.py). */
  private resolve(name: string, from: number): number | null {
    if (!this.labels) {
      const stored = new Map<string, number>(), local = new Map<string, Map<string, number>>(), scopes: string[] = [];
      let scope = '';
      for (let line = 1; line <= this.lines.length; line++) {
        const code = this.code(line);
        if (code.kind === 'label') {
          const forced = /^\s*::/.test(this.lines[line - 1]!);
          if (forced || !code.name!.startsWith('_')) { stored.set(code.name!, line); scope = code.name!; }
          else { const scoped = local.get(code.name!) ?? new Map<string, number>(); scoped.set(scope, line); local.set(code.name!, scoped); }
        }
        scopes[line] = scope;
      }
      this.labels = { stored, local, scopes };
    }
    const { stored, local, scopes } = this.labels;
    if (name.startsWith('::')) return stored.get(name.slice(2)) ?? null;
    if (name.startsWith('_') && local.has(name)) {
      const scoped = local.get(name)!;
      return scoped.get(scopes[from] ?? '') ?? (scoped.size === 1 ? [...scoped.values()][0]! : null);
    }
    return stored.get(name) ?? null;
  }

  /** How often a line's notes play, and on which tracks. */
  plays(line: number): { count: number; tracks: number[] } {
    const notes = this.notesOf(line);
    return { count: notes.length, tracks: [...new Set(notes.map(index => this.facts.notes[index]!.track))].sort((a, b) => a - b) };
  }

  /** Whether a line's notes can be moved, resized or deleted. Each is true or the reason why not. */
  can(line: number): { time: true | string; length: true | string; remove: true | string } {
    const code = this.code(line);
    if (code.kind !== 'note') { const no = 'Note not found in source.'; return { time: no, length: no, remove: no }; }
    const facts = this.runFacts(this.runOf(line));
    const length = code.value === 'r' ? 'Length uses a random range (_r). Edit it in the code.' : code.value === 'v' ? 'Length uses a variable (_v). Edit it in the code.'
      : code.length === null ? 'Length uses an expression. Edit it in the code.' : true;
    if (typeof facts === 'string') return { time: facts, length: length === true ? facts : length, remove: facts };
    const edit = new RunEdit(this, facts);
    const index = edit.indexOf(line);
    const state = edit.timeline().state[index] ?? null;
    if (state === null) return { time: WAIT_UNKNOWN, length: length === true ? WAIT_UNKNOWN : length, remove: WAIT_UNKNOWN };
    const timed = edit.timeline().at[index] === null ? 'Timing depends on surrounding code. Edit it in the code.' : true;
    const nowait = state && !certain(code) ? uncounted(code) : true;
    const observed = facts.tracks.size ? true : 'Note is absent from the score.';
    const time = observed !== true ? observed : timed !== true ? timed : nowait;
    return { time, length: length !== true ? length : observed !== true ? observed : nowait, remove: observed !== true ? observed : nowait };
  }

  /** Transposes the notes of lines, keeping each one's spelling. */
  transpose(lines: Iterable<number>, semitones: number): Outcome {
    const changed = new Map<number, string>();
    for (const line of new Set(lines)) {
      const code = this.code(line);
      if (code.kind !== 'note') continue;
      const text = transposeLine(this.lines[line - 1]!, semitones);
      if (text === null) return refuse(semitones > 0 ? 'Pitch exceeds key 127 (G9). Choose a lower pitch.' : 'Pitch is below key 0. Choose a higher pitch.');
      changed.set(line, text);
    }
    if (!changed.size) return refuse('No notes to move');
    return this.lineEdit(changed, line => ({ line, to: line, delta: 0, semitones }),
      `${plural(changed.size, 'line')}: ${semitones > 0 ? '+' : ''}${semitones}`);
  }

  /** Sets note velocities. _r and _v never apply to velocity. */
  velocity(entries: Iterable<{ line: number; velocity: number }>): Outcome {
    const changed = new Map<number, string>(), values = new Map<number, number>();
    for (const { line, velocity } of entries) {
      const code = this.code(line);
      if (code.kind !== 'note') continue;
      const value = Math.max(0, Math.min(MAX_VELOCITY, Math.round(velocity)));
      values.set(line, value);
      if (code.velocity !== value) changed.set(line, withArgument(this.lines[line - 1]!, code, 0, value));
    }
    if (!values.size) return refuse('No notes to change');
    if (!changed.size) return refuse('Velocity unchanged.');
    return this.lineEdit(changed, line => ({ line, to: line, delta: 0, velocity: values.get(line)! }), 'Velocity changed.');
  }

  private lineEdit(changed: Map<number, string>, outcome: (line: number) => LineOutcome, summary: string): Plan {
    const changes = [...changed].sort((a, b) => a[0] - b[0]).map(([line, text]) => {
      const from = this.starts[line - 1]!;
      return { from, to: from + this.lines[line - 1]!.length, insert: text };
    });
    const lines = [...this.lines];
    for (const [line, text] of changed) lines[line - 1] = text;
    return { ok: true, changes, text: lines.join('\n'), lines: [...changed.keys()].sort((a, b) => a - b).map(outcome), added: [], summary };
  }

  /** Sets note lengths in ticks. With notewait on, the following waits absorb the difference. */
  length(entries: Iterable<{ line: number; length: number }>): Outcome {
    const work = new Work(this);
    const outcomes: LineOutcome[] = [];
    for (const { line, length } of entries) {
      const code = this.code(line);
      if (code.kind !== 'note') continue;
      if (code.value) return refuse(code.value === 'r' ? 'Length uses a random range (_r). Edit it in the code.' : 'Length uses a variable (_v). Edit it in the code.');
      if (code.length === null) return refuse('Length uses an expression. Edit it in the code.');
      const ticks = Math.round(length);
      if (ticks < 0 || ticks > MAX_LENGTH) return refuse('Length is out of range. Choose a supported length.');
      if (ticks === code.length) continue;
      const edit = work.edit(line);
      if (typeof edit === 'string') return refuse(edit);
      const failed = edit.setLength(edit.indexOf(line), ticks);
      if (failed) return refuse(failed);
      outcomes.push({ line, to: line, delta: 0, length: ticks });
    }
    if (!outcomes.length) return refuse('Length unchanged.');
    return work.finish(outcomes, [], 'Note lengths changed.');
  }

  /** Deletes notes. With notewait on, a wait replaces each note. */
  remove(lines: Iterable<number>): Outcome {
    const work = new Work(this);
    const outcomes: LineOutcome[] = [];
    for (const line of new Set(lines)) {
      if (this.code(line).kind !== 'note') continue;
      const edit = work.edit(line);
      if (typeof edit === 'string') return refuse(edit);
      const failed = edit.remove(edit.indexOf(line));
      if (failed) return refuse(failed);
      outcomes.push({ line, to: null, delta: 0 });
    }
    if (!outcomes.length) return refuse('No notes to delete. Select notes in the code or score.');
    return work.finish(outcomes, [], `${plural(outcomes.length, 'note line')} deleted.`);
  }

  /** Moves notes by ticks and semitones, each within its own run. */
  move(lines: Iterable<number>, delta: number, semitones = 0): Outcome {
    if (!delta) return semitones ? this.transpose(lines, semitones) : refuse('Nothing to move');
    const work = new Work(this);
    const moves: { line: number; edit: RunEdit; piece: Piece; at: number; text: string }[] = [];
    for (const line of [...new Set(lines)].sort((a, b) => a - b)) {
      const code = this.code(line);
      if (code.kind !== 'note') continue;
      const edit = work.edit(line);
      if (typeof edit === 'string') return refuse(edit);
      const index = edit.indexOf(line);
      const at = edit.original.at[index];
      if (at === null || at === undefined) return refuse('Timing depends on surrounding code. Edit it in the code.');
      const text = semitones ? transposeLine(this.lines[line - 1]!, semitones) : this.lines[line - 1]!;
      if (text === null) return refuse(semitones > 0 ? 'Pitch exceeds key 127 (G9). Choose a lower pitch.' : 'Pitch is below key 0. Choose a higher pitch.');
      moves.push({ line, edit, piece: edit.pieces[index]!, at, text });
    }
    if (!moves.length) return refuse('No notes to move');
    for (const move of moves) {
      const failed = move.edit.remove(move.edit.pieces.indexOf(move.piece));
      if (failed) return refuse(failed);
    }
    // Process in start order so simultaneous notes keep their order.
    moves.sort((a, b) => a.at - b.at || a.line - b.line);
    for (const move of moves) {
      const failed = move.edit.insert(move.at + delta, move.text, move.line);
      if (failed) return refuse(failed);
      const crossed = move.edit.crossesTranspose(move.piece, move.edit.pieces.find(piece => piece.tag === move.line)!);
      if (crossed) return refuse(crossed);
    }
    const outcomes = moves.map(move => ({ line: move.line, to: null as number | null, delta, ...(semitones ? { semitones } : {}) }));
    return work.finish(outcomes, [], `${plural(moves.length, 'note')} moved ${delta > 0 ? 'later' : 'earlier'} by ${Math.abs(delta)} ticks`, true);
  }

  /** Inserts notes. key is as the score shows it. The track's transpose is subtracted. */
  insert(notes: Iterable<{ track: number; tick: number; key: number; velocity: number; length: number }>): Outcome {
    const work = new Work(this);
    let tag = -1, count = 0;
    for (const note of notes) {
      const velocity = Math.max(0, Math.min(MAX_VELOCITY, Math.round(note.velocity))), length = Math.max(0, Math.round(note.length));
      const failed = this.placeIn(work, note.track, note.tick, tag--, (edit, offset) => {
        const shift = edit.transposeAt(offset, note.track);
        if (typeof shift === 'string') return { reason: shift };
        const key = note.key - shift;
        if (key < 0 || key > MAX_KEY) return { reason: 'Key is out of range. Choose a key from 0 to 127.' };
        return { line: `${edit.indent(offset)}${noteName(key)} ${velocity}, ${length}` };
      });
      if (failed) return refuse(failed);
      count++;
    }
    if (!count) return refuse('No notes to add');
    return work.finish([], [], `${plural(count, 'note')} added`);
  }

  /** Inserts a line (a zero-time command like "volume 80", or a note) where a track's code is at a tick.

      Goes into the run playing then, splitting the wait it falls in and landing before notes that
      start at that tick. plan.placed says how often it plays. */
  placeLine(track: number, tick: number, line: string): Outcome {
    const work = new Work(this);
    const code = line.trim();
    const failed = this.placeIn(work, track, tick, -1, (edit, offset) => ({ line: edit.indent(offset) + code }));
    if (failed) return refuse(failed);
    return work.finish([], [], `${code} inserted.`);
  }

  /** Inserts at the first of places() that accepts it. text builds the line for a place or refuses. */
  private placeIn(work: Work, track: number, tick: number, tag: number,
    text: (edit: RunEdit, offset: number) => { line: string } | { reason: string }): string | undefined {
    const places = this.places(track, tick);
    if (typeof places === 'string') return places;
    let first: string | undefined;
    for (const place of places) {
      const edit = work.editRun(place.facts);
      // Roll back a refusing place.
      const saved = edit.save();
      const line = text(edit, place.offset);
      const failed = 'reason' in line ? line.reason : edit.insert(place.offset, line.line, tag);
      if (!failed) return undefined;
      edit.restore(saved);
      first ??= failed;
    }
    return first ?? 'Timing depends on surrounding code. Edit it in the code.';
  }

  /** Copies notes `shift` ticks later, into whatever code their track runs then. */
  duplicate(sources: Iterable<{ line: number; track: number; tick: number }>, shift: number): Outcome {
    if (shift <= 0) return refuse('Nothing to copy to');
    const work = new Work(this);
    let tag = -1, count = 0;
    const seen = new Set<number>();
    for (const source of sources) {
      if (seen.has(source.line) || this.code(source.line).kind !== 'note') continue;
      seen.add(source.line);
      const text = this.lines[source.line - 1]!;
      const comment = COMMENT.exec(text);
      const code = (comment ? text.slice(0, comment.index) : text).trim();
      const failed = this.placeIn(work, source.track, source.tick + shift, tag--, (edit, offset) => ({ line: edit.indent(offset) + code }));
      if (failed) return refuse(failed);
      count++;
    }
    if (!count) return refuse('No notes to copy');
    return work.finish([], [], `${plural(count, 'note')} copied`);
  }

  /** Where a track's code is at a tick: run, offset and that play's start tick.

      At a run boundary the run that plays fewest times comes first. A note there plays every
      time its run does. */
  places(track: number, tick: number): { facts: RunFacts; offset: number; start: number }[] | string {
    if (tick < 0) return 'Position is before the start. Choose a later position.';
    const sorted = this.trackFacts(track).sorted;
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (sorted[mid]!.tick <= tick) lo = mid + 1; else hi = mid; }
    const around = new Set<number>();
    for (const at of [sorted[lo - 1]?.tick, sorted[lo]?.tick]) if (at !== undefined) for (const each of sorted) if (each.tick === at) around.add(each.line);
    if (!around.size) return `No timing reference for track ${track}. Edit it in the code.`;
    const found: { facts: RunFacts; offset: number; start: number; rank: number; plays: number }[] = [];
    let why = '', uncertain = false;
    const seen = new Set<number>();
    for (const line of around) {
      const run = this.runOf(line);
      if (seen.has(run.first)) continue;
      seen.add(run.first);
      const facts = this.runFacts(run);
      if (typeof facts === 'string') { why = facts; continue; }
      const timeline = timelineOf(this.pieces(run), facts.entry);
      const at = timeline.at[line - run.first], ticks = this.trackFacts(track).byLine.get(line);
      if (at === null || at === undefined || !ticks) { uncertain = true; continue; }
      if (timeline.end === null) uncertain = true;
      const known = timeline.end ?? Math.max(...timeline.at.filter((each): each is number => each !== null));
      const plays = [...facts.tracks.values()].reduce((sum, starts) => sum + starts.length, 0);
      for (const observed of ticks) {
        const start = observed - at, offset = tick - start;
        if (offset < 0 || offset > known) continue;
        found.push({ facts, offset, start, rank: offset > 0 && offset < known ? 0 : offset === 0 ? 1 : 2, plays });
        break;
      }
    }
    // Past everything known of the track, its code has ended or gone where Pysar can't follow.
    if (!found.length && sorted[lo] === undefined && !why && !uncertain) return 'Position is beyond this code section. Edit it in the code.';
    if (!found.length) return why || 'No editable code section plays at this position. Edit it in the code.';
    found.sort((a, b) => Number(a.rank > 0) - Number(b.rank > 0) || a.plays - b.plays || a.rank - b.rank);
    return found.map(({ facts, offset, start }) => ({ facts, offset, start }));
  }

  hasTranspose(): boolean {
    if (this.transposes === null) {
      this.transposes = false;
      for (let line = 1; line <= this.lines.length; line++) if (this.code(line).transpose !== undefined) { this.transposes = true; break; }
    }
    return this.transposes;
  }

  /** @internal */
  factsOf(run: Run) { return this.runFacts(run); }
  /** @internal */
  piecesOf(run: Run) { return this.pieces(run); }
  /** @internal */
  noteFacts() { return this.facts.notes; }
  /** @internal */
  passEnd() { return this.facts.until ?? null; }
  /** @internal */
  lineStart(line: number) { return this.starts[line - 1]!; }
}

/** Collects the runs an edit changes and builds the resulting text. */
class Work {
  private readonly editor: ScoreEditor;
  private readonly runs = new Map<number, RunEdit>();
  constructor(editor: ScoreEditor) { this.editor = editor; }
  edit(line: number): RunEdit | string {
    const facts = this.editor.factsOf(this.editor.runOf(line));
    if (typeof facts === 'string') return facts;
    if (!facts.tracks.size) return 'Note is absent from the score.';
    return this.editRun(facts);
  }
  editRun(facts: RunFacts): RunEdit {
    let edit = this.runs.get(facts.run.first);
    if (!edit) { edit = new RunEdit(this.editor, facts); this.runs.set(facts.run.first, edit); }
    return edit;
  }

  /** Builds the text changes after verifying every other command keeps its time. */
  finish(outcomes: LineOutcome[], extra: AddedNote[], summary: string, movedLines = false): Outcome {
    const editor = this.editor;
    for (const edit of this.runs.values()) { const failed = edit.verify(); if (failed) return refuse(failed); }
    const lines: string[] = [], where = new Map<Piece, number>();
    const runs = [...this.runs.values()].sort((a, b) => a.run.first - b.run.first);
    let line = 1;
    for (const edit of runs) {
      for (; line < edit.run.first; line++) lines.push(editor.lines[line - 1]!);
      for (const piece of edit.pieces) if (!piece.removed) { lines.push(piece.text); where.set(piece, lines.length); }
      line = edit.run.last + 1;
    }
    for (; line <= editor.lines.length; line++) lines.push(editor.lines[line - 1]!);
    const text = lines.join('\n');
    const changes = normalize(runs.flatMap(edit => edit.changes()), editor.text);
    if (applyChanges(editor.text, changes) !== text) return refuse('Couldn\'t preserve this edit. Edit it in the code.');
    // Map old lines to new ones and expand new notes to every play of their run.
    const after = (old: number) => {
      for (const edit of runs) if (old >= edit.run.first && old <= edit.run.last) {
        const piece = edit.pieces.find(each => each.line === old && !each.added);
        return piece && !piece.removed ? where.get(piece) ?? null : null;
      }
      let shift = 0;
      for (const edit of runs) if (edit.run.last < old) shift += edit.pieces.filter(piece => !piece.removed).length - (edit.run.last - edit.run.first + 1);
      return old + shift;
    };
    const added: AddedNote[] = [...extra];
    const until = editor.passEnd();
    for (const edit of runs) {
      for (const piece of edit.pieces) {
        if (!piece.added || piece.removed || piece.code.kind !== 'note' || piece.intended === undefined) continue;
        const at = where.get(piece)!;
        // A moved line: record where it went. Its notes move with it.
        if (piece.tag !== undefined && piece.tag > 0) {
          const outcome = outcomes.find(each => each.line === piece.tag && each.to === null);
          if (movedLines && outcome) outcome.to = at;
          continue;
        }
        for (const [track, starts] of edit.facts.tracks) {
          const offset = edit.transposeAt(piece.intended, track);
          for (const start of starts) {
            // Plays past the pass end aren't heard.
            if (until !== null && start + piece.intended >= until) continue;
            added.push({ track, tick: start + piece.intended, key: piece.code.key! + (typeof offset === 'number' ? offset : 0),
              velocity: piece.code.velocity ?? 0, length: piece.code.length ?? null, line: at });
          }
        }
      }
    }
    const moved = new Set(outcomes.filter(each => movedLines && each.to !== null).map(each => each.line));
    for (const outcome of outcomes) if (!moved.has(outcome.line) && outcome.to !== null) outcome.to = after(outcome.line);
    added.sort((a, b) => a.tick - b.tick || a.track - b.track);
    const placed: { line: number; plays: number }[] = [];
    for (const edit of runs) for (const piece of edit.pieces) {
      if (!piece.added || piece.removed || piece.code.kind !== 'other' || piece.intended === undefined) continue;
      const plays = [...edit.facts.tracks.values()].reduce((sum, starts) => sum + starts.filter(start => until === null || start + piece.intended! < until).length, 0);
      placed.push({ line: where.get(piece)!, plays });
    }
    return { ok: true, changes, text, lines: outcomes, added, summary, ...(placed.length ? { placed } : {}) };
  }
}

/** A run under edit, as pieces that edits remove, add and change. */
class RunEdit {
  readonly facts: RunFacts;
  readonly run: Run;
  readonly pieces: Piece[];
  readonly original: Timeline;
  private readonly editor: ScoreEditor;
  private readonly before: Piece[];
  constructor(editor: ScoreEditor, facts: RunFacts) {
    this.editor = editor; this.facts = facts; this.run = facts.run;
    this.pieces = editor.piecesOf(facts.run);
    this.before = this.pieces.map(piece => ({ ...piece }));
    this.original = timelineOf(this.before, facts.entry);
  }
  timeline(entry = this.facts.entry): Timeline { return timelineOf(this.pieces, entry); }
  indexOf(line: number): number { return this.pieces.findIndex(piece => piece.line === line && !piece.added); }
  save(): Piece[] { return this.pieces.map(piece => ({ ...piece })); }
  restore(saved: Piece[]) { this.pieces.splice(0, this.pieces.length, ...saved); }

  /** Indentation for a new line at an offset, taken from the surrounding code. */
  indent(offset: number): string {
    const timeline = this.timeline();
    let found = '';
    this.pieces.forEach((piece, i) => {
      if (piece.removed || piece.code.kind === 'blank' || piece.code.kind === 'label') return;
      if (!found || (timeline.at[i] ?? Infinity) <= offset) found = indentOf(piece.text);
    });
    return found || '    ';
  }

  private setText(index: number, text: string) {
    const piece = this.pieces[index]!;
    piece.text = text; piece.code = parseLine(text); piece.edited = true;
  }
  private setWait(index: number, ticks: number) {
    const piece = this.pieces[index]!;
    if (ticks <= 0) { this.drop(index); return; }
    this.setText(index, withArgument(piece.text, piece.code, 0, ticks));
  }
  private drop(index: number) {
    if (this.pieces[index]!.added) this.pieces.splice(index, 1); else this.pieces[index]!.removed = true;
  }
  /** The next piece that isn't removed. With blank, also skips blank lines and comments. */
  private next(index: number, step: 1 | -1, blank: boolean): number {
    for (let i = index + step; i >= 0 && i < this.pieces.length; i += step) {
      const piece = this.pieces[i]!;
      if (piece.removed || (blank && piece.code.kind === 'blank')) continue;
      return i;
    }
    return -1;
  }
  private isWait = (index: number) => index >= 0 && this.pieces[index]!.code.kind === 'wait';

  /** Takes ticks from the waits right after a piece. */
  private take(index: number, ticks: number): string | undefined {
    const waits: number[] = [];
    let sum = 0;
    for (let i = this.next(index - 1, 1, true); this.isWait(i) && sum < ticks; i = this.next(i, 1, true)) { waits.push(i); sum += this.pieces[i]!.code.ticks!; }
    if (sum < ticks) return `Note-wait timing advances ${plural(sum, 'tick')}, not ${ticks}. Edit it in the code.`;
    let left = ticks;
    const used: number[] = [];
    for (const i of waits) {
      const wait = this.pieces[i]!.code.ticks!;
      if (wait <= left) { left -= wait; used.push(i); }
      else { this.setWait(i, wait - left); left = 0; }
      if (!left) break;
    }
    for (const i of used.reverse()) this.drop(i);
    return undefined;
  }
  /** Adds ticks to the wait right after a piece, or inserts one. */
  private give(index: number, ticks: number, reference: Piece) {
    const next = this.next(index - 1, 1, true);
    if (this.isWait(next)) { this.setWait(next, this.pieces[next]!.code.ticks! + ticks); return; }
    const text = `${indentOf(reference.text) || '    '}wait ${ticks}`;
    this.pieces.splice(index, 0, { line: null, text, code: parseLine(text), added: true });
  }

  /** Inserts a note at an offset: after commands starting there, before what waits from there.

      A wait it falls into is split. A zero-time command (placeLine()) also goes before notes
      starting there so they play with it. */
  insert(offset: number, text: string, tag: number): string | undefined {
    const code = parseLine(text);
    if (code.kind === 'switch' || code.cut === 'switch') return 'A notewait switch changes subsequent timing. Add it in the code.';
    if (code.kind !== 'note' && code.kind !== 'other') return code.kind === 'wait' || code.kind === 'cut' ? 'Only zero-duration commands can be inserted here.' : 'Invalid command.';
    if (offset < 0) return 'Position is before this code section. Choose a later position.';
    const command = code.kind === 'other';
    const timeline = this.timeline();
    let index = -1, split: { first: number; second: number } | null = null;
    for (let i = 0; i < this.pieces.length; i++) {
      const piece = this.pieces[i]!;
      if (piece.removed) continue;
      const at = timeline.at[i]!;
      if (at === null) return 'Timing depends on surrounding code. Edit it in the code.';
      if (piece.code.kind === 'cut') { if (offset === at) { index = i; break; } return 'Position is beyond this code section. Edit it in the code.'; }
      if (command && piece.code.kind === 'note' && offset === at) { index = i; break; }
      const ticks = advance(piece.code, timeline.state[i]!);
      if (ticks === null) { if (offset === at) { index = i; break; } return 'Timing depends on surrounding code. Edit it in the code.'; }
      if (ticks > 0) {
        if (offset === at) { index = i; break; }
        if (offset < at + ticks) {
          if (piece.code.kind !== 'wait') return 'A preceding note is still waiting (notewait_on). Choose a later position.';
          index = i; split = { first: offset - at, second: at + ticks - offset };
          break;
        }
      }
    }
    if (index < 0) {
      if (timeline.end !== offset) return 'Position is beyond this code section. Edit it in the code.';
      index = this.pieces.length;
    }
    const state = index < this.pieces.length ? timeline.state[index]! : timeline.last;
    if (state === null && !command) return WAIT_UNKNOWN;
    if (state && !command && !certain(code)) return code.length === 0 ? 'Length 0 waits for all track notes (notewait_on). Choose a nonzero length.' : 'Wait length cannot be determined. Edit it in the code.';
    const note: Piece = { line: null, text, code, added: true, intended: offset, tag };
    let after: number;
    if (split) {
      const wait = this.pieces[index]!;
      this.setWait(index, split.first);
      const rest = `${indentOf(wait.text) || '    '}wait ${split.second}`;
      this.pieces.splice(index + 1, 0, note, { line: null, text: rest, code: parseLine(rest), added: true });
      after = index + 2;
    } else {
      this.pieces.splice(index, 0, note);
      after = index + 1;
    }
    return state && !command ? this.take(after, code.length!) : undefined;
  }

  /** Removes a note. With notewait on its wait is kept. */
  remove(index: number): string | undefined {
    const piece = this.pieces[index]!;
    const state = this.timeline().state[index]!;
    if (state === null) return WAIT_UNKNOWN;
    if (!state) {
      piece.removed = true;
      // Merge the waits on either side.
      const before = this.next(index, -1, false), after = this.next(index, 1, false);
      if (this.isWait(before) && this.isWait(after)) {
        const ticks = this.pieces[before]!.code.ticks! + this.pieces[after]!.code.ticks!;
        this.drop(after); this.setWait(before, ticks);
      }
      return undefined;
    }
    if (!certain(piece.code)) return uncounted(piece.code);
    const ticks = piece.code.length!;
    const before = this.next(index, -1, false), after = this.next(index, 1, false);
    if (this.isWait(after)) { piece.removed = true; this.setWait(after, this.pieces[after]!.code.ticks! + ticks); }
    else if (this.isWait(before)) { piece.removed = true; this.setWait(before, this.pieces[before]!.code.ticks! + ticks); }
    else {
      const comment = COMMENT.exec(piece.text);
      piece.removed = true;
      const text = `${indentOf(piece.text) || '    '}wait ${ticks}${comment ? ` ${piece.text.slice(comment.index).trimStart()}` : ''}`;
      this.pieces.splice(index + 1, 0, { line: null, text, code: parseLine(text), added: true });
    }
    return undefined;
  }

  /** Sets a note's length. With notewait on, the next wait absorbs the difference. */
  setLength(index: number, ticks: number): string | undefined {
    const piece = this.pieces[index]!;
    const state = this.timeline().state[index]!;
    if (state === null) return WAIT_UNKNOWN;
    const old = piece.code.length!;
    if (state && !certain(piece.code)) return uncounted(piece.code);
    if (state && ticks === 0) return 'Length 0 waits for all track notes (notewait_on). Choose a nonzero length.';
    this.setText(index, withArgument(piece.text, piece.code, 1, ticks));
    if (!state) return undefined;
    return ticks > old ? this.take(index + 1, ticks - old) : (this.give(index + 1, old - ticks, piece), undefined);
  }

  /** Refuses a move across a transpose command. The note's key would change. */
  crossesTranspose(from: Piece, to: Piece): string | undefined {
    const a = this.pieces.indexOf(from), b = this.pieces.indexOf(to);
    for (let i = Math.min(a, b) + 1; i < Math.max(a, b); i++) {
      const piece = this.pieces[i]!;
      if (!piece.removed && piece.code.transpose !== undefined) return 'Move crosses a transpose command and changes pitch. Edit it in the code.';
    }
    return undefined;
  }

  /** The track's transpose at an offset.

      Read from score notes in the same transpose span, else from the transpose command before it.
      0 in a text without transposes. */
  transposeAt(offset: number, track: number): number | string {
    const timeline = this.timeline();
    // The run's span between the transposes around the offset.
    let from = 0, to = this.pieces.length, known: number | null | undefined;
    for (let i = 0; i < this.pieces.length; i++) {
      const piece = this.pieces[i]!, at = timeline.at[i] ?? Infinity;
      if (piece.removed || piece.code.transpose === undefined) continue;
      if (at <= offset) { from = i; known = piece.code.transpose; } else { to = i; break; }
    }
    const notes = this.editor.noteFacts();
    const shifts = new Set<number>();
    for (let i = from; i < to; i++) {
      const piece = this.pieces[i]!;
      if (piece.added || piece.removed || piece.code.kind !== 'note' || piece.line === null) continue;
      for (const index of this.editor.notesOf(piece.line)) {
        const note = notes[index]!;
        // Keys clamped to 0 or 127 by the player say nothing about the transpose.
        if (note.track === track && note.key > 0 && note.key < MAX_KEY) shifts.add(note.key - piece.code.key!);
      }
    }
    if (shifts.size === 1) return [...shifts][0]!;
    if (shifts.size > 1) return 'Transposition change is unknown. Edit it in the code.';
    if (typeof known === 'number') return known;
    if (known === null) return 'Transposition amount is unknown. Edit it in the code.';
    if (!this.editor.hasTranspose()) return 0;
    return 'Conditional transposition is unknown (transpose). Edit it in the code.';
  }

  /** Checks that every command except waits and edited notes keeps its start, and the run its end. */
  verify(): string | undefined {
    const entries = this.facts.entry === null && this.facts.same ? [true, false] : [this.facts.entry];
    for (const entry of entries) {
      const before = timelineOf(this.before, entry), after = timelineOf(this.pieces, entry);
      if (before.end !== after.end) return 'Couldn\'t preserve subsequent timing. Edit it in the code.';
      for (let i = 0; i < this.pieces.length; i++) {
        const piece = this.pieces[i]!;
        if (piece.removed) continue;
        if (piece.added) {
          if (piece.intended !== undefined && after.at[i] !== piece.intended) return 'Couldn\'t place the note at this time. Edit it in the code.';
          continue;
        }
        if (piece.code.kind === 'wait' || piece.code.kind === 'blank') continue;
        const was = this.before.findIndex(each => each.line === piece.line);
        if (before.at[was] !== after.at[i] || before.state[was] !== after.state[i]) return 'Couldn\'t preserve surrounding timing. Edit it in the code.';
      }
    }
    return undefined;
  }

  /** Text changes: removed and changed lines, and added lines after their predecessor. */
  changes(): { from: number; to: number; insert: string }[] {
    const editor = this.editor, out: { from: number; to: number; insert: string }[] = [];
    const lineFrom = (line: number) => editor.lineStart(line), lineTo = (line: number) => editor.lineStart(line) + editor.lines[line - 1]!.length;
    let anchor: number | null = null, pending: string[] = [];
    const flush = (next: number | null) => {
      if (!pending.length) return;
      if (anchor !== null) out.push({ from: lineTo(anchor), to: lineTo(anchor), insert: `\n${pending.join('\n')}` });
      else if (next !== null) out.push({ from: lineFrom(next), to: lineFrom(next), insert: `${pending.join('\n')}\n` });
      else out.push({ from: lineFrom(this.run.first), to: lineFrom(this.run.first), insert: `${pending.join('\n')}\n` });
      pending = [];
    };
    for (const piece of this.pieces) {
      if (piece.added) { if (!piece.removed) pending.push(piece.text); continue; }
      const line = piece.line!;
      if (piece.removed) {
        const last = line === editor.lines.length;
        out.push(last && line > 1 ? { from: lineTo(line - 1), to: lineTo(line), insert: '' } : { from: lineFrom(line), to: last ? lineTo(line) : lineFrom(line + 1), insert: '' });
        continue;
      }
      flush(line);
      if (piece.edited && piece.text !== editor.lines[line - 1]) out.push({ from: lineFrom(line), to: lineTo(line), insert: piece.text });
      anchor = line;
    }
    flush(null);
    return out;
  }
}

/** Sorts changes and merges overlapping ones.

    Touching changes stay separate. Merging them would shift neighbouring lines in CodeMirror's mapping. */
function normalize(changes: { from: number; to: number; insert: string }[], text: string) {
  const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
  const out: { from: number; to: number; insert: string }[] = [];
  for (const change of sorted) {
    const last = out.at(-1);
    if (last && (change.from < last.to || (change.from === last.from && change.to === last.from && last.to === last.from))) {
      last.insert += text.slice(last.to, Math.max(last.to, change.from)) + change.insert;
      last.to = Math.max(last.to, change.to);
    } else out.push({ ...change });
  }
  return out;
}

/** Applies sorted, non-overlapping changes to a text. */
export function applyChanges(text: string, changes: readonly { from: number; to: number; insert: string }[]): string {
  let out = '', at = 0;
  for (const change of changes) { out += text.slice(at, change.from) + change.insert; at = change.to; }
  return out + text.slice(at);
}
