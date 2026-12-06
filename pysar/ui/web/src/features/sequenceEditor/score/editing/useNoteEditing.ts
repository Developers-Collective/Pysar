import { redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { ChangeSet, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import type { ScoreModel } from "../scoreModel";
import { noteEditContext } from "./noteEditContext";
import type { Context, Edit, NoteEditing, NoteEditingOptions } from "./noteEditingTypes";
import { noteEditOverlay } from "./noteEditOverlay";
import { emptyOverlay, type NoteOverlay } from "./noteOverlay";
import { type Outcome, type Plan } from "./scoreEditTypes";
import { EDITING_UNAVAILABLE, FIX_SCORE_ERRORS, NO_SCORE, SOURCE_LINE_UNAVAILABLE } from "./scoreEditWords";
import { useNoteReconciliation } from "./useNoteReconciliation";

const NOTICE_MS = 3200;

interface ReconciledNote {
  track: number;
  tick: number;
  key: number;
  line: number;
}

interface NoteOverlayState {
  base: ScoreModel;
  doc: Text;
  overlay: NoteOverlay;
}

/** Translate score gestures into source edits and temporary overlays. */
export function useNoteEditing(options: NoteEditingOptions): NoteEditing {
  const { model } = options;
  const [overlay, setOverlay] = useState<NoteOverlayState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // The code after the last edit and the score it built on. While the code is
  // unchanged, that score plus the overlay is exactly what the code plays.
  const trusted = useRef<{ base: ScoreModel; doc: Text } | null>(null);

  // Notes to pick once the edited code's score arrives.
  const pending = useRef<{
    doc: Text;
    notes: ReconciledNote[];
  } | null>(null);

  // An edit whose code still waits for its score. The edit is undone if the
  // code turns out to be invalid MML.
  const checking = useRef<{ doc: Text } | null>(null);
  const lastVelocity = useRef<number | null>(null);
  const context = useRef<{ key: unknown[]; value: Context | string } | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const editor = options.editor();
  const doc = editor?.state.doc ?? null;

  // The overlay is valid only for this score and the code the last edit
  // produced.
  const live = overlay && overlay.base === model && overlay.doc === doc ? overlay.overlay : null;
  useNoteReconciliation(pending, optionsRef, model, checking, options, say, doc);

  const timer = useRef(0);
  function say(message: string) {
    setNotice(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);

  /**
   * The edit engine for the current code with the score mapped to its lines.
   * Memoized.
   */
  function contextOf(): Context | string {
    return noteEditContext({ optionsRef, overlay, context, trusted });
  }

  function off(): string | null {
    const { status } = optionsRef.current;
    const view = optionsRef.current.editor();
    if (!view || !optionsRef.current.model) {
      return NO_SCORE;
    }

    if (view.state.readOnly) {
      return EDITING_UNAVAILABLE;
    }

    if (status === "stale") {
      return FIX_SCORE_ERRORS;
    }

    if (status === "error" || status === "loading" || status === "missing") {
      return NO_SCORE;
    }

    return null;
  }

  function plan(edit: Edit): Outcome {
    const why = off();
    if (why) {
      return { ok: false, reason: why };
    }

    const found = contextOf();
    if (typeof found === "string") {
      return { ok: false, reason: found };
    }

    const { editor: engine, lineOf, note } = found;
    const lines = (indexes: Iterable<number>) => [...new Set([...indexes].map(lineOf).filter(line => line > 0))];
    const byLine = (values: Map<number, number>) => {
      const out = new Map<number, number>();
      for (const [index, value] of values) {
        const line = lineOf(index);
        if (line > 0 && !out.has(line)) {
          out.set(line, value);
        }
      }
      return [...out].map(([line, value]) => ({ line, value }));
    };
    const timed = edit.kind === "transpose" || edit.kind === "velocity" ? null : found.timeless;
    if (timed) {
      return { ok: false, reason: timed };
    }

    switch (edit.kind) {
      case "transpose":
        return engine.transpose(lines(edit.notes), edit.semitones);
      case "velocity":
        return engine.velocity(byLine(edit.values).map(({ line, value }) => ({ line, velocity: value })));
      case "length":
        return engine.length(byLine(edit.values).map(({ line, value }) => ({ line, length: value })));
      case "move":
        return engine.move(lines(edit.notes), edit.delta, edit.semitones);
      case "remove":
        return engine.remove(lines(edit.notes));
      case "insert":
        return engine.insert(edit.notes);
      case "duplicate":
        return engine.duplicate(
          edit.notes.flatMap(index => {
            const drawn = note(index);
            return drawn ? [{ line: lineOf(index), track: drawn.track, tick: drawn.tick }] : [];
          }),
          edit.shift,
        );
    }
  }

  /**
   * Merges a plan into the current overlay: changed notes, deleted ones and new
   * ones at every play.
   */
  function overlayOf(planned: Plan, found: Context, previous: NoteOverlay | null): NoteOverlay {
    return noteEditOverlay({ optionsRef }, planned, found, previous);
  }

  function apply(edit: Edit, settle?: ReadonlySet<number>): string | null {
    const planned = plan(edit);
    if (!planned.ok) {
      say(planned.reason);
      return planned.reason;
    }
    const found = contextOf();
    const view = optionsRef.current.editor();
    const base = optionsRef.current.model;
    if (typeof found === "string" || !view || !base) {
      return NO_SCORE;
    }

    const shown = overlay && overlay.base === base && overlay.doc === view.state.doc ? overlay.overlay : null;
    const next = overlayOf(planned, found, shown);
    if (settle) {
      next.settle = settle;
    }

    // Remember the picked and new notes to re-pick in the new score.
    const count = base.score.notes.length;
    const picked = [...optionsRef.current.selected].flatMap(index => {
      if (next.hidden.has(index)) {
        return [];
      }

      const edited = index < count ? next.notes.get(index) : next.added[index - count];
      const note = edited ?? found.note(index);
      if (!note) {
        return [];
      }

      return [
        {
          track: note.track,
          tick: note.tick,
          key: note.key,
          line: edited ? note.line : remapLine(planned, found, note.line),
        },
      ];
    });
    const fresh =
      edit.kind === "insert" || edit.kind === "duplicate"
        ? planned.added.map(note => ({ track: note.track, tick: note.tick, key: note.key, line: note.line }))
        : [];
    const firstLine = planned.lines.find(outcome => outcome.to !== null)?.to ?? planned.added[0]?.line ?? null;
    const after = Text.of(planned.text.split("\n"));
    const anchor =
      firstLine && firstLine <= after.lines
        ? after.line(firstLine).from + /^\s*/.exec(after.line(firstLine).text)![0].length
        : null;
    view.dispatch({
      changes: planned.changes,
      userEvent: `input.score.${edit.kind}`,
      ...(anchor !== null
        ? {
            selection: { anchor },
            effects: EditorView.scrollIntoView(anchor, {
              y: "nearest",
              yMargin: 48,
            }),
          }
        : {}),
    });
    const now = view.state.doc;
    trusted.current = { base, doc: now };
    setOverlay({ base, doc: now, overlay: next });
    pending.current = { doc: now, notes: fresh.length ? fresh : picked };
    checking.current = { doc: now };
    if (edit.kind === "velocity") {
      lastVelocity.current = [...edit.values.values()][0] ?? lastVelocity.current;
    }
    if (edit.kind === "insert") {
      lastVelocity.current = edit.notes[0]?.velocity ?? lastVelocity.current;
    }

    // Pick the new notes. Otherwise the selection stays.
    if (fresh.length) {
      optionsRef.current.select(new Set(fresh.map((_, i) => count + next.added.length - planned.added.length + i)));
    }
    setNotice(null);
    return null;
  }

  return {
    off: off(),
    overlay: live,
    notice,
    info(index) {
      const found = contextOf();
      if (typeof found === "string") {
        return null;
      }

      const line = found.lineOf(index);
      if (!line) {
        return null;
      }

      const code = found.editor.code(line);
      if (code.kind !== "note") {
        return null;
      }

      const plays = found.editor.plays(line);
      return {
        line,
        velocity: code.velocity ?? null,
        length: code.length ?? null,
        plays: Math.max(1, plays.count),
        tracks: plays.tracks,
      };
    },
    velocityOf(index) {
      const found = contextOf();
      if (typeof found === "string") {
        return null;
      }

      const line = found.lineOf(index);
      const code = line ? found.editor.code(line) : null;
      return code?.kind === "note" ? (code.velocity ?? null) : null;
    },
    can(index) {
      const found = contextOf();
      if (typeof found === "string") {
        return { time: found, length: found, remove: found };
      }

      const line = found.lineOf(index);
      const can = line
        ? found.editor.can(line)
        : {
            time: SOURCE_LINE_UNAVAILABLE,
            length: SOURCE_LINE_UNAVAILABLE,
            remove: SOURCE_LINE_UNAVAILABLE,
          };
      if (found.timeless) {
        return { time: found.timeless, length: found.timeless, remove: found.timeless };
      }

      return can;
    },
    plan,
    apply,
    undo() {
      const view = optionsRef.current.editor();
      return Boolean(view && undoDepth(view.state) && undo(view));
    },
    redo() {
      const view = optionsRef.current.editor();
      return Boolean(view && redoDepth(view.state) && redo(view));
    },
    velocityFor(track) {
      if (lastVelocity.current !== null) {
        return lastVelocity.current;
      }

      const base = optionsRef.current.model;
      const list = base?.byTrack.get(track)?.notes ?? [];
      if (!base || !list.length) {
        return 100;
      }

      const sorted = list.map(index => base.score.notes[index]!.velocity).sort((a, b) => a - b);
      return sorted[sorted.length >> 1] ?? 100;
    },
    preview(planned) {
      const found = contextOf();
      if (typeof found === "string") {
        return emptyOverlay();
      }

      return overlayOf(planned, found, live);
    },
    placeLine(track, tick, line) {
      const why = off();
      if (why) {
        return { ok: false, reason: why };
      }

      const found = contextOf();
      if (typeof found === "string") {
        return { ok: false, reason: found };
      }

      if (found.timeless) {
        return { ok: false, reason: found.timeless };
      }

      return found.editor.placeLine(track, tick, line);
    },
  };
}

/** Maps a line through a plan's changes. */
function remapLine(planned: Plan, found: Context, line: number): number {
  if (line < 1 || line > found.doc.lines) {
    return line;
  }

  const changes = ChangeSet.of(planned.changes, found.doc.length);
  const after = Text.of(planned.text.split("\n"));
  return after.lineAt(changes.mapPos(found.doc.line(line).from, 1)).number;
}
