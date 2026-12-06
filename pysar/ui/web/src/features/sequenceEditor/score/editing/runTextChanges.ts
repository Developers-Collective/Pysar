import type { RunEdit } from "./RunEdit";
import type { SourceChange } from "./scoreEditTypes";

/**
 * The text changes that a run edit makes, as offsets in the text before it.
 *
 * A removed line goes with its line break. Added lines go in after the last
 * kept line before them. At the run's start, they go in before the next kept
 * line instead.
 */
export function runTextChanges(edit: RunEdit): {
  from: number;
  to: number;
  insert: string;
}[] {
  const editor = edit.editor;
  const out: SourceChange[] = [];
  const lineFrom = (line: number) => editor.lineStart(line);
  const lineTo = (line: number) => editor.lineStart(line) + editor.lines[line - 1]!.length;
  let anchor: number | null = null;
  let pending: string[] = [];
  const flush = (next: number | null) => {
    if (!pending.length) {
      return;
    }

    if (anchor !== null) {
      out.push({ from: lineTo(anchor), to: lineTo(anchor), insert: `\n${pending.join("\n")}` });
    } else if (next !== null) {
      out.push({
        from: lineFrom(next),
        to: lineFrom(next),
        insert: `${pending.join("\n")}\n`,
      });
    } else {
      out.push({
        from: lineFrom(edit.run.first),
        to: lineFrom(edit.run.first),
        insert: `${pending.join("\n")}\n`,
      });
    }
    pending = [];
  };
  for (const piece of edit.pieces) {
    if (piece.added) {
      if (!piece.removed) {
        pending.push(piece.text);
      }
      continue;
    }
    const line = piece.line!;
    if (piece.removed) {
      const last = line === editor.lines.length;
      out.push(
        last && line > 1
          ? { from: lineTo(line - 1), to: lineTo(line), insert: "" }
          : {
              from: lineFrom(line),
              to: last ? lineTo(line) : lineFrom(line + 1),
              insert: "",
            },
      );
      continue;
    }
    flush(line);
    if (piece.edited && piece.text !== editor.lines[line - 1]) {
      out.push({
        from: lineFrom(line),
        to: lineTo(line),
        insert: piece.text,
      });
    }
    anchor = line;
  }
  flush(null);
  return out;
}
