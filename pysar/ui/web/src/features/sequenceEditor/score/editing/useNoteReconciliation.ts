import { undo, undoDepth } from "@codemirror/commands";
import { Text } from "@codemirror/state";
import type { RefObject } from "react";
import { useEffect, useRef } from "react";
import type { ScoreModel } from "../scoreModel";
import type { NoteEditingOptions } from "./noteEditingTypes";
import { EDIT_UNDONE } from "./scoreEditWords";

interface ReconciledNote {
  track: number;
  tick: number;
  key: number;
  line: number;
}

/**
 * Keep the picked notes and the last note edit in step with each new score.
 *
 * When a new score arrives, the picked notes are found again in it. When the
 * code after the last edit turns out to be invalid MML, the edit is undone
 * and say() shows a notice.
 */
export function useNoteReconciliation(
  pending: RefObject<{
    doc: Text;
    notes: ReconciledNote[];
  } | null>,
  optionsRef: RefObject<NoteEditingOptions>,
  model: ScoreModel | null,
  checking: RefObject<{ doc: Text } | null>,
  options: NoteEditingOptions,
  say: (message: string) => void,
  doc: Text | null,
) {
  // On a new score, re-find the picked notes in it.
  const previous = useRef<ScoreModel | null>(null);
  useEffect(() => {
    const wanted = pending.current;
    const view = optionsRef.current.editor();
    const before = previous.current;
    previous.current = model;
    if (!model || !view) {
      return;
    }

    // Not from an edit (an undo, typing): match picked notes by track, tick
    // and key. Indices shift when notes start or stop sounding.
    if (!wanted && before && before !== model && optionsRef.current.selected.size) {
      // Match by key, else by line (undoing a key change).
      const where = new Map<string, number[]>();
      const put = (key: string, index: number) => {
        const list = where.get(key);
        if (list) {
          list.push(index);
        } else {
          where.set(key, [index]);
        }
      };
      model.score.notes.forEach((note, index) => {
        put(`${note.track}:${note.tick}:k${note.key}`, index);
        put(`${note.track}:${note.tick}:l${note.line}`, index);
      });
      const picked = new Set<number>();
      let lost = 0;
      for (const index of optionsRef.current.selected) {
        const note = before.score.notes[index];
        const take = (key: string) => {
          const list = where.get(key);
          while (list?.length && picked.has(list[0]!)) {
            list.shift();
          }
          return list?.shift();
        };
        const found =
          note && !note.ghost
            ? (take(`${note.track}:${note.tick}:k${note.key}`) ?? take(`${note.track}:${note.tick}:l${note.line}`))
            : undefined;
        if (found === undefined) {
          lost++;
        } else {
          picked.add(found);
        }
      }

      // When more than a fifth of the picked notes are gone, the score is
      // likely another label's. Clear the selection then.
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
        if (list) {
          list.push(index);
        } else {
          where.set(key, [index]);
        }
      });
      const picked = new Set<number>();
      for (const note of wanted.notes) {
        const found = where.get(`${note.track}:${note.tick}:${note.key}:${note.line}`)?.shift();
        if (found !== undefined) {
          picked.add(found);
        }
      }
      pending.current = null;
      optionsRef.current.select(picked);
    } else if (wanted && text && text.changes.empty) {
      pending.current = null;
    }
  }, [model]);

  // Undo an edit whose code turns out to be invalid MML. A ready score of the
  // edited code confirms the edit instead.
  useEffect(() => {
    const view = optionsRef.current.editor();
    const waiting = checking.current;
    if (!view || !waiting) {
      return;
    }

    if (view.state.doc !== waiting.doc) {
      checking.current = null;
      return;
    }
    if (options.status === "stale") {
      checking.current = null;
      if (undoDepth(view.state)) {
        undo(view);
      }
      say(EDIT_UNDONE);
    } else if (options.status === "ready" && optionsRef.current.scoreText()?.changes.empty) {
      checking.current = null;
    }
  }, [options.status, doc, model]);
}
