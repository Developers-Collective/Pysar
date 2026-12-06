// Transpose and velocity edits on MML lines: the selection's, or the notes
// picked in the score. Every dialect writes a note on its own line as key,
// velocity and length ("gs2 74, 20"). Parsing and spelling come from
// score/editing/mmlLines.ts.

import type { ChangeSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { MAX_VELOCITY, parseLine, transposeLine } from "./score/editing/mmlLines";

/** Counts of MML note commands changed and skipped by a batch edit. */
export interface NoteEditResult {
  changed: number;
  skipped: number;
}

/** Line numbers covered by the selection, or the cursor's line. */
export function selectedLines(view: Pick<EditorView, "state">): number[] {
  const lines = new Set<number>();
  for (const range of view.state.selection.ranges) {
    const first = view.state.doc.lineAt(range.from).number;

    // A selection that ends at the start of a line leaves that line out.
    const end = range.to > range.from && view.state.doc.lineAt(range.to).from === range.to ? range.to - 1 : range.to;
    const last = view.state.doc.lineAt(Math.max(range.from, end)).number;
    for (let line = first; line <= last; line++) {
      lines.add(line);
    }
  }
  return [...lines].sort((a, b) => a - b);
}
const linesOf = (view: Pick<EditorView, "state">, lines?: Iterable<number>) =>
  lines
    ? [...new Set(lines)].filter(line => line >= 1 && line <= view.state.doc.lines).sort((a, b) => a - b)
    : selectedLines(view);

/**
 * Transposes the notes on the given lines, or the selection's. Notes that would
 * leave 0-127 are skipped.
 */
export function transpose(
  view: Pick<EditorView, "state" | "dispatch">,
  semitones: number,
  lines?: Iterable<number>,
): NoteEditResult {
  const changes: ChangeSpec[] = [];
  let skipped = 0;
  for (const number of linesOf(view, lines)) {
    const line = view.state.doc.line(number);
    const code = parseLine(line.text);
    if (code.kind !== "note" || !semitones) {
      continue;
    }

    const moved = transposeLine(line.text, semitones);
    if (moved === null) {
      skipped++;
      continue;
    }
    const [from, to] = code.word!;
    changes.push({
      from: line.from + from,
      to: line.from + to,
      insert: moved.slice(from, moved.length - (line.text.length - to)),
    });
  }
  if (changes.length) {
    view.dispatch({ changes, userEvent: "input.transpose" });
  }
  return { changed: changes.length, skipped };
}

/**
 * Scales note velocities on the given lines, or the selection's. Results are
 * clamped to 1-127. A note whose velocity isn't a decimal number stays as it
 * is and counts as skipped. 0x40 is one such velocity.
 */
export function scaleVelocity(
  view: Pick<EditorView, "state" | "dispatch">,
  factor: number,
  lines?: Iterable<number>,
): NoteEditResult {
  const changes: ChangeSpec[] = [];
  let skipped = 0;
  for (const number of linesOf(view, lines)) {
    const line = view.state.doc.line(number);
    const code = parseLine(line.text);
    if (code.kind !== "note") {
      continue;
    }

    const velocity = code.velocity;
    if (velocity === null || velocity === undefined) {
      skipped++;
      continue;
    }
    const next = Math.max(1, Math.min(MAX_VELOCITY, Math.round(velocity * factor)));
    if (next === velocity) {
      continue;
    }

    const [from, to] = code.args![0]!;
    changes.push({ from: line.from + from, to: line.from + to, insert: String(next) });
  }
  if (changes.length) {
    view.dispatch({ changes, userEvent: "input.velocity" });
  }
  return { changed: changes.length, skipped };
}

/** Count notes in the given lines or in the selection. */
export function selectedNoteCount(view: Pick<EditorView, "state">, lines?: Iterable<number>): number {
  return linesOf(view, lines).filter(number => parseLine(view.state.doc.line(number).text).kind === "note").length;
}
