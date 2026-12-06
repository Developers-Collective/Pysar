import { EditorView } from "@codemirror/view";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useCallback, useEffect, useMemo } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { SoundPlayer } from "../player/SoundPlayer";
import { setChangedLines, setLineTracks, setSelectedLines, setSoundingLines } from "./score/codeSync";
import { changedLines, gutterTracks } from "./score/scoreLinesModel";
import type { ScoreModel } from "./score/scoreModel";
import type { ScorePrefs } from "./score/scoreViewTypes";
import { useSoundingLines } from "./score/useSoundingLines";
import { type SequenceDraft } from "./sequenceDrafts";
import { inSequenceView } from "./sequenceFlow";
import type { ScoreText } from "./useScoreLineMapping";

interface CodeFollowState {
  on: boolean;
  preferred: number | null;
  last: number | null;

  /** performance.now() timestamp when the last followed track went quiet. */
  silentSince: number;
  quietUntil: number;
}

// How long the followed track may rest before the code follows another, in
// ms. Only when no track was picked. Rests in a melody are shorter.
const REST_MS = 1500;

interface EditorHighlightOptions {
  draft: SequenceDraft;
  setChanged: Dispatch<SetStateAction<{ changed: Set<number>; removed: Set<number> }>>;
  view: RefObject<EditorView | null>;
  revision: number;
  model: ScoreModel | null;
  scoreText: RefObject<ScoreText | null>;
  toCurrent: (line: number) => number;
  mapping: number;
  selectedNotes: ReadonlySet<number>;
  changed: { changed: Set<number>; removed: Set<number> };
  toScore: (line: number) => number;
  cursor: { line: number; column: number };
  following: RefObject<CodeFollowState>;
  player: SoundPlayer;
  archive: ArchiveDocument;
  sound: SoundRow;
  prefs: ScorePrefs;
  followTrack: number | null;
}

/** Keep code highlights and selected score notes in sync. */
export function useEditorHighlights({
  draft,
  setChanged,
  view,
  revision,
  model,
  scoreText,
  toCurrent,
  mapping,
  selectedNotes,
  changed,
  toScore,
  cursor,
  following,
  player,
  archive,
  sound,
  prefs,
  followTrack,
}: EditorHighlightOptions) {
  // Mark lines and notes changed since the last apply.
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = changedLines(draft.baseline, draft.text);
      setChanged(next);
      view.current?.dispatch({ effects: setChangedLines.of(next) });
    }, 120);
    return () => clearTimeout(timer);
  }, [draft, revision]);

  // Gutter colors: the tracks that run each line, mapped to the current text.
  useEffect(() => {
    const editor = view.current;
    if (!editor) {
      return;
    }

    const lines = new Map<number, number[]>();
    if (model && scoreText.current) {
      for (const [line, tracks] of gutterTracks(model, scoreText.current.source)) {
        lines.set(toCurrent(line), tracks);
      }
    }
    editor.dispatch({ effects: setLineTracks.of(lines) });
  }, [model, mapping]);

  // Highlight the lines of the notes picked in the score.
  useEffect(() => {
    const editor = view.current;
    if (!editor) {
      return;
    }

    const lines = new Map<number, number>();
    if (model) {
      for (const index of selectedNotes) {
        const note = model.score.notes[index];
        if (note) {
          const line = toCurrent(note.line);
          if (!lines.has(line)) {
            lines.set(line, note.track);
          }
        }
      }
    }
    editor.dispatch({ effects: setSelectedLines.of(lines) });
  }, [selectedNotes, model, mapping]);
  const changedNotes = useMemo(() => {
    const notes = new Set<number>();
    if (model && changed.changed.size) {
      model.score.notes.forEach((note, index) => {
        if (changed.changed.has(toCurrent(note.line))) {
          notes.add(index);
        }
      });
    }
    return notes;
  }, [model, changed, mapping]);
  const scoreLine = model ? toScore(cursor.line) : 0;
  const cursorNotes = useMemo(() => new Set(model?.lineNotes.get(scoreLine) ?? []), [model, scoreLine]);

  /**
   * Highlight sounding lines. Follow scrolls to a line of one sounding track.
   * Track preference: Prefer a track open or picked in the score. Then try the
   * cursor's track followed by the last followed track, then the lowest. Paused
   * for QUIET_MS after the user types, clicks or scrolls in the code.
   */
  const onSounding = useCallback(
    (lines: Map<number, number[]>) => {
      const editor = view.current;
      if (!editor) {
        return;
      }

      const current = new Map<number, number>();
      const byTrack = new Map<number, number[]>();
      for (const [line, tracks] of lines) {
        const now = toCurrent(line);
        if (now < 1 || now > editor.state.doc.lines) {
          continue;
        }

        if (!current.has(now)) {
          current.set(now, tracks[0]!);
        }
        for (const track of tracks) {
          const list = byTrack.get(track);
          if (list) {
            list.push(now);
          } else {
            byTrack.set(track, [now]);
          }
        }
      }
      editor.dispatch({ effects: setSoundingLines.of(current) });
      const follow = following.current;
      if (!follow.on || !byTrack.size || performance.now() < follow.quietUntil) {
        return;
      }

      // The followed track rests at times. The code then stays put instead of
      // jumping to another track's line. Without a picked track it moves to
      // the lowest sounding track once the rest gets long.
      const wanted = follow.preferred ?? follow.last;
      if (wanted !== null && !byTrack.has(wanted)) {
        const now = performance.now();
        if (!follow.silentSince) {
          follow.silentSince = now;
        }
        if (follow.preferred !== null || now - follow.silentSince < REST_MS) {
          return;
        }
      }

      const track = wanted !== null && byTrack.has(wanted) ? wanted : Math.min(...byTrack.keys());
      follow.last = track;
      follow.silentSince = 0;
      const target = editor.state.doc.line(Math.min(...byTrack.get(track)!));
      if (!inSequenceView(editor.state, target.from)) {
        return;
      }

      const box = editor.scrollDOM.getBoundingClientRect();
      const at = editor.coordsAtPos(target.from);
      if (!at || at.top < box.top + 28 || at.bottom > box.bottom - 28) {
        editor.dispatch({
          effects: EditorView.scrollIntoView(target.from, { y: "center" }),
        });
      }
    },
    [toCurrent],
  );
  useSoundingLines(player, archive.id, sound.sound_id, model, onSounding);
  following.current.preferred =
    followTrack ??
    prefs.expanded?.[0] ??
    (model && selectedNotes.size ? (model.score.notes[[...selectedNotes][0]!]?.track ?? null) : null) ??
    (model && cursorNotes.size
      ? (model.score.notes[[...cursorNotes][0]!]?.track ?? null)
      : (model?.lineTracks.get(scoreLine)?.[0] ?? null));

  return { changedNotes, cursorNotes };
}
