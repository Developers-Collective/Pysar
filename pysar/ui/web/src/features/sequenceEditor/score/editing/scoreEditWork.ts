import { RunEdit } from "./RunEdit";
import { applyChanges, normalize } from "./runTimeline";
import type { ScoreSource } from "./ScoreSource";
import type { AddedNote, LineOutcome, Outcome, Piece, RunFacts } from "./scoreEditTypes";
import { EDIT_NOT_PRESERVED, NOTE_ABSENT, refuse } from "./scoreEditWords";

/** Collects the runs an edit changes and builds the resulting text. */
export class Work {
  private readonly editor: ScoreSource;
  private readonly runs = new Map<number, RunEdit>();
  constructor(editor: ScoreSource) {
    this.editor = editor;
  }
  edit(line: number): RunEdit | string {
    const facts = this.editor.factsOf(this.editor.runOf(line));
    if (typeof facts === "string") {
      return facts;
    }

    if (!facts.tracks.size) {
      return NOTE_ABSENT;
    }

    return this.editRun(facts);
  }
  editRun(facts: RunFacts): RunEdit {
    let edit = this.runs.get(facts.run.first);
    if (!edit) {
      edit = new RunEdit(this.editor, facts);
      this.runs.set(facts.run.first, edit);
    }
    return edit;
  }

  /**
   * Checks the edit and turns it into a plan for the source text.
   *
   * The check refuses the edit when a command other than a wait or an edited
   * note would start at a different tick. The plan holds the text changes,
   * the new line of each outcome and one added note per play of a new note.
   *
   * Pass movedLines when the edit removed the outcomes' lines and inserted
   * them again, as a move does. Each outcome's to is then the line that its
   * note moved to.
   */
  finish(outcomes: LineOutcome[], extra: AddedNote[], summary: string, movedLines = false): Outcome {
    const editor = this.editor;
    for (const edit of this.runs.values()) {
      const failed = edit.verify();
      if (failed) {
        return refuse(failed);
      }
    }
    const lines: string[] = [];
    const where = new Map<Piece, number>();
    const runs = [...this.runs.values()].sort((a, b) => a.run.first - b.run.first);
    let line = 1;
    for (const edit of runs) {
      for (; line < edit.run.first; line++) {
        lines.push(editor.lines[line - 1]!);
      }
      for (const piece of edit.pieces) {
        if (!piece.removed) {
          lines.push(piece.text);
          where.set(piece, lines.length);
        }
      }
      line = edit.run.last + 1;
    }
    for (; line <= editor.lines.length; line++) {
      lines.push(editor.lines[line - 1]!);
    }
    const text = lines.join("\n");
    const changes = normalize(
      runs.flatMap(edit => edit.changes()),
      editor.text,
    );
    if (applyChanges(editor.text, changes) !== text) {
      return refuse(EDIT_NOT_PRESERVED);
    }

    // Map old lines to new ones and expand new notes to every play of their
    // run.
    const after = (old: number) => {
      for (const edit of runs) {
        if (old >= edit.run.first && old <= edit.run.last) {
          const piece = edit.pieces.find(each => each.line === old && !each.added);
          return piece && !piece.removed ? (where.get(piece) ?? null) : null;
        }
      }
      let shift = 0;
      for (const edit of runs) {
        if (edit.run.last < old) {
          shift += edit.pieces.filter(piece => !piece.removed).length - (edit.run.last - edit.run.first + 1);
        }
      }
      return old + shift;
    };
    const added: AddedNote[] = [...extra];
    const until = editor.passEnd();
    for (const edit of runs) {
      for (const piece of edit.pieces) {
        if (!piece.added || piece.removed || piece.code.kind !== "note" || piece.intended === undefined) {
          continue;
        }

        const at = where.get(piece)!;

        // A moved line: record where it went. Its notes move with it.
        if (piece.tag !== undefined && piece.tag > 0) {
          const outcome = outcomes.find(each => each.line === piece.tag && each.to === null);
          if (movedLines && outcome) {
            outcome.to = at;
          }
          continue;
        }
        for (const [track, starts] of edit.facts.tracks) {
          const offset = edit.transposeAt(piece.intended, track);
          for (const start of starts) {
            // A note that would play at or after the end of the pass isn't
            // heard.
            if (until !== null && start + piece.intended >= until) {
              continue;
            }

            added.push({
              track,
              tick: start + piece.intended,
              key: piece.code.key! + (typeof offset === "number" ? offset : 0),
              velocity: piece.code.velocity ?? 0,
              length: piece.code.length ?? null,
              line: at,
            });
          }
        }
      }
    }
    const moved = new Set(outcomes.filter(each => movedLines && each.to !== null).map(each => each.line));
    for (const outcome of outcomes) {
      if (!moved.has(outcome.line) && outcome.to !== null) {
        outcome.to = after(outcome.line);
      }
    }
    added.sort((a, b) => a.tick - b.tick || a.track - b.track);
    const placed: { line: number; plays: number }[] = [];
    for (const edit of runs) {
      for (const piece of edit.pieces) {
        if (!piece.added || piece.removed || piece.code.kind !== "other" || piece.intended === undefined) {
          continue;
        }

        const plays = [...edit.facts.tracks.values()].reduce(
          (sum, starts) => sum + starts.filter(start => until === null || start + piece.intended! < until).length,
          0,
        );
        placed.push({ line: where.get(piece)!, plays });
      }
    }
    return { ok: true, changes, text, lines: outcomes, added, summary, ...(placed.length ? { placed } : {}) };
  }
}
