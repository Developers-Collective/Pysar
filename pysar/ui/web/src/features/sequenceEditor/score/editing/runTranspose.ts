import { MAX_KEY } from "./mmlLines";
import type { RunEdit } from "./RunEdit";
import { CONDITIONAL_TRANSPOSE, TRANSPOSE_AMOUNT_UNKNOWN, TRANSPOSE_CHANGE_UNKNOWN } from "./scoreEditWords";

/**
 * The track's transpose at offset in edit's run, or the reason it can't be
 * known. RunEdit.transposeAt() describes the rules.
 */
export function runTransposeAt(edit: RunEdit, offset: number, track: number): number | string {
  const timeline = edit.timeline();

  // Find the pieces between the transpose commands around offset.
  let from = 0;
  let to = edit.pieces.length;
  let known: number | null | undefined;
  for (let i = 0; i < edit.pieces.length; i++) {
    const piece = edit.pieces[i]!;
    const at = timeline.at[i] ?? Infinity;
    if (piece.removed || piece.code.transpose === undefined) {
      continue;
    }

    if (at <= offset) {
      from = i;
      known = piece.code.transpose;
    } else {
      to = i;
      break;
    }
  }
  const notes = edit.editor.noteFacts();
  const shifts = new Set<number>();
  for (let i = from; i < to; i++) {
    const piece = edit.pieces[i]!;
    if (piece.added || piece.removed || piece.code.kind !== "note" || piece.line === null) {
      continue;
    }

    for (const index of edit.editor.notesOf(piece.line)) {
      const note = notes[index]!;

      // Keys clamped to 0 or 127 by the player say nothing about the transpose.
      if (note.track === track && note.key > 0 && note.key < MAX_KEY) {
        shifts.add(note.key - piece.code.key!);
      }
    }
  }
  if (shifts.size === 1) {
    return [...shifts][0]!;
  }

  if (shifts.size > 1) {
    return TRANSPOSE_CHANGE_UNKNOWN;
  }

  if (typeof known === "number") {
    return known;
  }

  if (known === null) {
    return TRANSPOSE_AMOUNT_UNKNOWN;
  }

  if (!edit.editor.hasTranspose()) {
    return 0;
  }

  return CONDITIONAL_TRANSPOSE;
}
