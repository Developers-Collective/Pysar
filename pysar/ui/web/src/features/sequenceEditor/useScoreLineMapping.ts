import { ChangeSet, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScoreModel } from "./score/scoreModel";
import type { SequenceDraft } from "./sequenceDrafts";

/** The text a score was computed for, plus the edits made since. */
export interface ScoreText {
  source: string;
  doc: Text;
  changes: ChangeSet;
  inverse: ChangeSet | null;
}

/**
 * Maps line numbers between the score's text and the current text.
 *
 * The score is from the last text that checked out. Each tracker holds the
 * edits made since its text's score was requested.
 */
export function useScoreLineMapping(
  draft: SequenceDraft,
  score: { source: string | null; model: ScoreModel | null },
  view: React.RefObject<EditorView | null>,
) {
  const trackers = useRef(new Map<string, ChangeSet>([[draft.text, ChangeSet.empty(draft.text.length)]]));
  const scoreText = useRef<ScoreText | null>(null);
  const model = score.model;
  const [mapping, setMapping] = useState(0);
  useEffect(() => {
    if (score.source === null) {
      return;
    }

    const changes =
      trackers.current.get(score.source) ?? (score.source === draft.text ? ChangeSet.empty(score.source.length) : null);
    if (!changes) {
      scoreText.current = null;
      return;
    }
    scoreText.current = { source: score.source, doc: Text.of(score.source.split("\n")), changes, inverse: null };

    // Drop trackers older than the text this score is for.
    let seen = false;
    for (const text of [...trackers.current.keys()]) {
      if (text === score.source) {
        seen = true;
      } else if (!seen) {
        trackers.current.delete(text);
      }
    }
    setMapping(n => n + 1);
  }, [score.source, model]);

  /** Maps a score line to the current text. toScore maps back. */
  const toCurrent = useCallback(
    (line: number) => {
      const known = scoreText.current;
      const editor = view.current;
      if (!known || !editor || known.changes.empty) {
        return line;
      }

      const pos = known.doc.line(Math.max(1, Math.min(line, known.doc.lines))).from;
      return editor.state.doc.lineAt(Math.min(editor.state.doc.length, known.changes.mapPos(pos, 1))).number;
    },
    [mapping],
  );
  const toScore = useCallback(
    (line: number) => {
      const known = scoreText.current;
      const editor = view.current;
      if (!known || !editor || known.changes.empty) {
        return line;
      }

      known.inverse ??= known.changes.invert(known.doc);
      const pos = editor.state.doc.line(Math.max(1, Math.min(line, editor.state.doc.lines))).from;
      return known.doc.lineAt(Math.min(known.doc.length, known.inverse.mapPos(pos, -1))).number;
    },
    [mapping],
  );

  /** Applies a code edit to every tracker. */
  function follow(changes: ChangeSet) {
    for (const [text, tracked] of trackers.current) {
      trackers.current.set(text, tracked.compose(changes));
    }
    if (scoreText.current) {
      scoreText.current.changes = scoreText.current.changes.compose(changes);
      scoreText.current.inverse = null;
    }
  }

  /** Starts tracking a text whose score was just requested. */
  function track(text: string) {
    if (!trackers.current.has(text)) {
      trackers.current.set(text, ChangeSet.empty(text.length));
    }

    // Keep only the last four requests plus the shown score's text.
    for (const old of [...trackers.current.keys()].slice(0, -4)) {
      if (old !== scoreText.current?.source) {
        trackers.current.delete(old);
      }
    }
  }
  return { scoreText, mapping, toCurrent, toScore, follow, track };
}

export type ScoreLineMapping = ReturnType<typeof useScoreLineMapping>;
