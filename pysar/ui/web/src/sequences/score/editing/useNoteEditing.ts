import { useEffect, useRef, useState } from 'react';
import { ChangeSet, MapMode, Text } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import type { ScoreModel } from '../scoreModel';
import { ScoreEditor, type Outcome, type Plan } from './scoreEdits';
import { emptyOverlay, type DrawnNote, type NoteOverlay } from './noteOverlay';

// Hooks score note editing (scoreEdits.ts) into the editor. Input is the score mapped to the
// current code lines. Output is one code editor transaction. Undo and Apply then work as for
// typing. So do checks and the draft's score. Until the new score arrives the overlay shows the result and
// further edits build on it. The old score plus the edits equals the new score exactly, except
// for note durations where voices run out. Picked notes stay picked in the new score. An edit
// that makes the MML invalid is undone.

export type Edit =
  | { kind: 'transpose'; notes: number[]; semitones: number }
  | { kind: 'velocity'; values: Map<number, number> }
  | { kind: 'length'; values: Map<number, number> }
  | { kind: 'move'; notes: number[]; delta: number; semitones: number }
  | { kind: 'remove'; notes: number[] }
  | { kind: 'insert'; notes: { track: number; tick: number; key: number; velocity: number; length: number }[] }
  | { kind: 'duplicate'; notes: number[]; shift: number };

/** A note as the current code has it. */
export interface NoteInfo {
  /** Current line, 0 when unknown. */
  line: number;
  /** Written velocity and length. null when not plain numbers. */
  velocity: number | null; length: number | null;
  /** How often the line plays, and on which tracks. */
  plays: number; tracks: number[];
}

export interface NoteEditing {
  /** Why notes can't be edited now. null when they can. */
  off: string | null;
  /** Notes of edits whose score hasn't arrived. */
  overlay: NoteOverlay | null;
  /** A short-lived message about the last edit. */
  notice: string | null;
  info(index: number): NoteInfo | null;
  /** Fast written-velocity lookup for drawing. null when not a plain number. */
  velocityOf(index: number): number | null;
  can(index: number): { time: true | string; length: true | string; remove: true | string };
  /** Plans an edit without applying it. */
  plan(edit: Edit): Outcome;
  /** Applies an edit. Returns the refusal reason or null. settle names the dropped notes to animate. */
  apply(edit: Edit, settle?: ReadonlySet<number>): string | null;
  undo(): boolean;
  redo(): boolean;
  /** Velocity for a new note: the last one used, else the track's typical velocity. */
  velocityFor(track: number): number;
  /** The overlay a plan would produce, for previews. */
  preview(plan: Plan): NoteOverlay;
  /** Plans inserting a line (a zero-time command or a note) into a track at a tick (ScoreEditor.placeLine). */
  placeLine(track: number, tick: number, line: string): Outcome;
}

export interface NoteEditingOptions {
  editor: () => EditorView | null;
  model: ScoreModel | null;
  /** The ScoreStatus. 'stale' means the MML has mistakes. */
  status: string;
  /** The score's text and the code changes since. */
  scoreText: () => { doc: Text; changes: ChangeSet } | null;
  dialect: string;
  selected: ReadonlySet<number>;
  select(notes: ReadonlySet<number>): void;
}

interface Context {
  doc: Text; editor: ScoreEditor;
  /** A note's current line, 0 when unknown. */
  lineOf(index: number): number;
  note(index: number): DrawnNote | null;
  /** Why time edits are unavailable now. */
  timeless: string | null;
}

const NOTICE_MS = 3200;

export function useNoteEditing(options: NoteEditingOptions): NoteEditing {
  const { model } = options;
  const [overlay, setOverlay] = useState<{ base: ScoreModel; doc: Text; overlay: NoteOverlay } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The code after the last edit and the score it built on. While the code is unchanged, that
  // score plus the overlay is exactly what the code plays.
  const trusted = useRef<{ base: ScoreModel; doc: Text } | null>(null);
  // Notes to pick once the edited code's score arrives.
  const pending = useRef<{ doc: Text; notes: { track: number; tick: number; key: number; line: number }[] } | null>(null);
  // An edit awaiting its check. Undone if the check fails.
  const checking = useRef<{ doc: Text } | null>(null);
  const lastVelocity = useRef<number | null>(null);
  const context = useRef<{ key: unknown[]; value: Context | string } | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const editor = options.editor();
  const doc = editor?.state.doc ?? null;
  // The overlay is valid only for this score and the code the last edit produced.
  const live = overlay && overlay.base === model && overlay.doc === doc ? overlay.overlay : null;

  // On a new score, re-find the picked notes in it.
  const previous = useRef<ScoreModel | null>(null);
  useEffect(() => {
    const wanted = pending.current, view = optionsRef.current.editor(), before = previous.current;
    previous.current = model;
    if (!model || !view) return;
    // Not from an edit (an undo, typing): match picked notes by track, tick and key. Indices shift
    // when notes start or stop sounding.
    if (!wanted && before && before !== model && optionsRef.current.selected.size) {
      // Match by key, else by line (undoing a key change).
      const where = new Map<string, number[]>();
      const put = (key: string, index: number) => { const list = where.get(key); if (list) list.push(index); else where.set(key, [index]); };
      model.score.notes.forEach((note, index) => { put(`${note.track}:${note.tick}:k${note.key}`, index); put(`${note.track}:${note.tick}:l${note.line}`, index); });
      const picked = new Set<number>();
      let lost = 0;
      for (const index of optionsRef.current.selected) {
        const note = before.score.notes[index];
        const take = (key: string) => { const list = where.get(key); while (list?.length && picked.has(list[0]!)) list.shift(); return list?.shift(); };
        const found = note && !note.ghost ? take(`${note.track}:${note.tick}:k${note.key}`) ?? take(`${note.track}:${note.tick}:l${note.line}`) : undefined;
        if (found === undefined) lost++; else picked.add(found);
      }
      // If most are gone (another label's score), clear the selection.
      optionsRef.current.select(lost > optionsRef.current.selected.size / 5 ? new Set() : picked);
      return;
    }
    const text = optionsRef.current.scoreText();
    // The edit's own score: re-pick its notes at their new positions.
    if (wanted && text && text.changes.empty && view.state.doc === wanted.doc) {
      const where = new Map<string, number[]>();
      model.score.notes.forEach((note, index) => {
        const key = `${note.track}:${note.tick}:${note.key}:${note.line}`;
        const list = where.get(key);
        if (list) list.push(index); else where.set(key, [index]);
      });
      const picked = new Set<number>();
      for (const note of wanted.notes) {
        const found = where.get(`${note.track}:${note.tick}:${note.key}:${note.line}`)?.shift();
        if (found !== undefined) picked.add(found);
      }
      pending.current = null;
      optionsRef.current.select(picked);
    } else if (wanted && text && text.changes.empty) pending.current = null;
  }, [model]);

  // Undo an edit whose code fails the check. Its arrived score confirms it.
  useEffect(() => {
    const view = optionsRef.current.editor(), waiting = checking.current;
    if (!view || !waiting) return;
    if (view.state.doc !== waiting.doc) { checking.current = null; return; }
    if (options.status === 'stale') {
      checking.current = null;
      if (undoDepth(view.state)) undo(view);
      say('Edit reverted: invalid MML.');
    } else if (options.status === 'ready' && optionsRef.current.scoreText()?.changes.empty) checking.current = null;
  }, [options.status, doc, model]);

  const timer = useRef(0);
  function say(message: string) {
    setNotice(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);

  /** The edit engine for the current code with the score mapped to its lines. Memoized. */
  function contextOf(): Context | string {
    const { model: base, scoreText, dialect } = optionsRef.current, view = optionsRef.current.editor();
    if (!view || !base) return 'No score available.';
    const known = scoreText();
    if (!known) return 'Score updating. Wait before editing.';
    const now = view.state.doc, shown = overlay && overlay.base === base && overlay.doc === now ? overlay.overlay : null;
    // scoreText updates a moment after the model (in the editor's effect). It's part of the key too.
    const key = [base, now, shown, dialect, known.doc, known.changes];
    if (context.current && context.current.key.every((each, i) => each === key[i])) return context.current.value;
    const changes = known.changes, from = known.doc;
    const mapped = (line: number) => {
      if (changes.empty) return line;
      if (line < 1 || line > from.lines) return 0;
      const row = from.line(line);
      const start = changes.mapPos(row.from, 1, MapMode.TrackDel), end = changes.mapPos(row.to, -1, MapMode.TrackDel);
      return start === null || end === null ? 0 : now.lineAt(start).number;
    };
    const notes = base.score.notes;
    const lines = new Int32Array(notes.length);
    notes.forEach((note, index) => {
      if (shown?.hidden.has(index)) return;
      lines[index] = shown?.notes.get(index)?.line ?? mapped(note.line);
    });
    const note = (index: number): DrawnNote | null => {
      if (index >= notes.length) return shown?.added[index - notes.length] ?? null;
      if (shown?.hidden.has(index)) return null;
      const edited = shown?.notes.get(index);
      return edited ?? { ...notes[index]!, line: lines[index]! };
    };
    const facts = {
      notes: [...notes.map((each, index) => {
        const drawn = shown?.notes.get(index);
        return { track: each.track, tick: drawn?.tick ?? each.tick, key: drawn?.key ?? each.key, velocity: drawn?.velocity ?? each.velocity, line: lines[index]! };
      }), ...(shown?.added ?? []).map(each => ({ track: each.track, tick: each.tick, key: each.key, velocity: each.velocity, line: each.line }))],
      marks: base.score.marks.map(mark => ({ track: mark.track, tick: mark.tick, line: mapped(mark.line), kind: mark.kind })),
      truncated: base.score.truncated,
      until: base.score.seconds ? base.tickAt(base.scale) : null,
    };
    const fresh = changes.empty, ours = trusted.current?.base === base && trusted.current.doc === now;
    const value: Context = {
      doc: now, editor: new ScoreEditor(now.toString(), facts, dialect),
      lineOf: index => index >= notes.length ? shown?.added[index - notes.length]?.line ?? 0 : lines[index] ?? 0,
      note, timeless: fresh || ours ? null : 'Score updating. Wait before editing.',
    };
    context.current = { key, value };
    return value;
  }

  function off(): string | null {
    const { status } = optionsRef.current, view = optionsRef.current.editor();
    if (!view || !optionsRef.current.model) return 'No score available.';
    if (view.state.readOnly) return 'Editing unavailable. Wait before retrying.';
    if (status === 'stale') return 'Fix MML errors before editing the score.';
    if (status === 'error' || status === 'loading' || status === 'missing') return 'Score unavailable.';
    return null;
  }

  function plan(edit: Edit): Outcome {
    const why = off();
    if (why) return { ok: false, reason: why };
    const found = contextOf();
    if (typeof found === 'string') return { ok: false, reason: found };
    const { editor: engine, lineOf, note } = found;
    const lines = (indexes: Iterable<number>) => [...new Set([...indexes].map(lineOf).filter(line => line > 0))];
    const byLine = (values: Map<number, number>) => {
      const out = new Map<number, number>();
      for (const [index, value] of values) { const line = lineOf(index); if (line > 0 && !out.has(line)) out.set(line, value); }
      return [...out].map(([line, value]) => ({ line, value }));
    };
    const timed = edit.kind === 'transpose' || edit.kind === 'velocity' ? null : found.timeless;
    if (timed) return { ok: false, reason: timed };
    switch (edit.kind) {
      case 'transpose': return engine.transpose(lines(edit.notes), edit.semitones);
      case 'velocity': return engine.velocity(byLine(edit.values).map(({ line, value }) => ({ line, velocity: value })));
      case 'length': return engine.length(byLine(edit.values).map(({ line, value }) => ({ line, length: value })));
      case 'move': return engine.move(lines(edit.notes), edit.delta, edit.semitones);
      case 'remove': return engine.remove(lines(edit.notes));
      case 'insert': return engine.insert(edit.notes);
      case 'duplicate': return engine.duplicate(edit.notes.flatMap(index => {
        const drawn = note(index);
        return drawn ? [{ line: lineOf(index), track: drawn.track, tick: drawn.tick }] : [];
      }), edit.shift);
    }
  }

  /** Merges a plan into the current overlay: changed notes, deleted ones and new ones at every play. */
  function overlayOf(planned: Plan, found: Context, previous: NoteOverlay | null): NoteOverlay {
    const base = optionsRef.current.model!;
    const next: NoteOverlay = previous ? { ...previous, notes: new Map(previous.notes), hidden: new Set(previous.hidden), added: [...previous.added] } : emptyOverlay();
    const changes = ChangeSet.of(planned.changes, found.doc.length);
    const after = Text.of(planned.text.split('\n'));
    const remap = (line: number) => line < 1 || line > found.doc.lines ? 0 : after.lineAt(changes.mapPos(found.doc.line(line).from, 1)).number;
    const indexes = new Map<number, number[]>();
    const count = base.score.notes.length;
    for (let index = 0; index < count + next.added.length; index++) {
      if (next.hidden.has(index)) continue;
      const line = found.lineOf(index);
      if (!line) continue;
      const list = indexes.get(line);
      if (list) list.push(index); else indexes.set(line, [index]);
    }
    for (const [index, note] of next.notes) next.notes.set(index, { ...note, line: remap(note.line) });
    next.added = next.added.map(note => ({ ...note, line: remap(note.line) }));
    const outcomes = new Map(planned.lines.map(outcome => [outcome.line, outcome]));
    for (const [line, outcome] of outcomes) for (const index of indexes.get(line) ?? []) {
      const was = found.note(index);
      if (!was) continue;
      if (outcome.to === null) {
        if (index >= count) next.added[index - count] = { ...was, line: 0, end: was.at };
        else { next.hidden.add(index); next.notes.delete(index); }
        continue;
      }
      const tick = was.tick + outcome.delta, at = base.timeAt(tick);
      const note: DrawnNote = { ...was, tick, at, end: was.end + at - was.at, key: was.key + (outcome.semitones ?? 0), line: outcome.to };
      if (outcome.velocity !== undefined) note.velocity = outcome.velocity;
      if (outcome.length !== undefined) note.end = Math.max(at, base.timeAt(tick + outcome.length));
      if (index >= count) next.added[index - count] = note; else next.notes.set(index, note);
    }
    const step = base.score.timebase / 4;
    for (const added of planned.added) {
      const at = base.timeAt(added.tick);
      next.added.push({ track: added.track, tick: added.tick, at, end: base.timeAt(added.tick + (added.length || step)), key: added.key, velocity: added.velocity, line: added.line });
    }
    next.added = next.added.filter(note => note.line > 0);
    next.at = performance.now();
    return next;
  }

  function apply(edit: Edit, settle?: ReadonlySet<number>): string | null {
    const planned = plan(edit);
    if (!planned.ok) { say(planned.reason); return planned.reason; }
    const found = contextOf(), view = optionsRef.current.editor(), base = optionsRef.current.model;
    if (typeof found === 'string' || !view || !base) return 'No score available.';
    const shown = overlay && overlay.base === base && overlay.doc === view.state.doc ? overlay.overlay : null;
    const next = overlayOf(planned, found, shown);
    if (settle) next.settle = settle;
    // Remember the picked and new notes to re-pick in the new score.
    const count = base.score.notes.length;
    const picked = [...optionsRef.current.selected].flatMap(index => {
      if (next.hidden.has(index)) return [];
      const edited = index < count ? next.notes.get(index) : next.added[index - count];
      const note = edited ?? found.note(index);
      if (!note) return [];
      return [{ track: note.track, tick: note.tick, key: note.key, line: edited ? note.line : remapLine(planned, found, note.line) }];
    });
    const fresh = edit.kind === 'insert' || edit.kind === 'duplicate'
      ? planned.added.map(note => ({ track: note.track, tick: note.tick, key: note.key, line: note.line })) : [];
    const firstLine = planned.lines.find(outcome => outcome.to !== null)?.to ?? planned.added[0]?.line ?? null;
    const after = Text.of(planned.text.split('\n'));
    const anchor = firstLine && firstLine <= after.lines ? after.line(firstLine).from + /^\s*/.exec(after.line(firstLine).text)![0].length : null;
    view.dispatch({
      changes: planned.changes, userEvent: `input.score.${edit.kind}`,
      ...(anchor !== null ? { selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'nearest', yMargin: 48 }) } : {}),
    });
    const now = view.state.doc;
    trusted.current = { base, doc: now };
    setOverlay({ base, doc: now, overlay: next });
    pending.current = { doc: now, notes: fresh.length ? fresh : picked };
    checking.current = { doc: now };
    if (edit.kind === 'velocity') lastVelocity.current = [...edit.values.values()][0] ?? lastVelocity.current;
    if (edit.kind === 'insert') lastVelocity.current = edit.notes[0]?.velocity ?? lastVelocity.current;
    // Pick the new notes. Otherwise the selection stays.
    if (fresh.length) optionsRef.current.select(new Set(fresh.map((_, i) => count + next.added.length - planned.added.length + i)));
    setNotice(null);
    return null;
  }

  return {
    off: off(),
    overlay: live,
    notice,
    info(index) {
      const found = contextOf();
      if (typeof found === 'string') return null;
      const line = found.lineOf(index);
      if (!line) return null;
      const code = found.editor.code(line);
      if (code.kind !== 'note') return null;
      const plays = found.editor.plays(line);
      return { line, velocity: code.velocity ?? null, length: code.length ?? null, plays: Math.max(1, plays.count), tracks: plays.tracks };
    },
    velocityOf(index) {
      const found = contextOf();
      if (typeof found === 'string') return null;
      const line = found.lineOf(index), code = line ? found.editor.code(line) : null;
      return code?.kind === 'note' ? code.velocity ?? null : null;
    },
    can(index) {
      const found = contextOf();
      if (typeof found === 'string') return { time: found, length: found, remove: found };
      const line = found.lineOf(index);
      const can = line ? found.editor.can(line) : { time: 'Source line unavailable. Wait for the score to update.', length: 'Source line unavailable. Wait for the score to update.', remove: 'Source line unavailable. Wait for the score to update.' };
      if (found.timeless) return { time: found.timeless, length: found.timeless, remove: found.timeless };
      return can;
    },
    plan,
    apply,
    undo() { const view = optionsRef.current.editor(); return Boolean(view && undoDepth(view.state) && undo(view)); },
    redo() { const view = optionsRef.current.editor(); return Boolean(view && redoDepth(view.state) && redo(view)); },
    velocityFor(track) {
      if (lastVelocity.current !== null) return lastVelocity.current;
      const base = optionsRef.current.model;
      const list = base?.byTrack.get(track)?.notes ?? [];
      if (!base || !list.length) return 100;
      const sorted = list.map(index => base.score.notes[index]!.velocity).sort((a, b) => a - b);
      return sorted[sorted.length >> 1] ?? 100;
    },
    preview(planned) {
      const found = contextOf();
      if (typeof found === 'string') return emptyOverlay();
      return overlayOf(planned, found, live);
    },
    placeLine(track, tick, line) {
      const why = off();
      if (why) return { ok: false, reason: why };
      const found = contextOf();
      if (typeof found === 'string') return { ok: false, reason: found };
      if (found.timeless) return { ok: false, reason: found.timeless };
      return found.editor.placeLine(track, tick, line);
    },
  };
}

/** Maps a line through a plan's changes. */
function remapLine(planned: Plan, found: Context, line: number): number {
  if (line < 1 || line > found.doc.lines) return line;
  const changes = ChangeSet.of(planned.changes, found.doc.length);
  const after = Text.of(planned.text.split('\n'));
  return after.lineAt(changes.mapPos(found.doc.line(line).from, 1)).number;
}
