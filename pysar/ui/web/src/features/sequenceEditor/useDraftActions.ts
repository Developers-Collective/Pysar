// Draft mutations and transport sync: code updates, apply, revert, stale
// archive reconciliation, source export and draft preview selection.

import type { EditorView, ViewUpdate } from "@codemirror/view";
import { useEffect } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { SoundPlayer } from "../player/SoundPlayer";
import { APPLIED, ARCHIVE_CLOSED, CHECKED_UNCHANGED } from "./editorWords";
import { flashLines } from "./score/codeSync";
import { draftChanged, type SequenceDraft } from "./sequenceDrafts";
import { allowSequenceEdit, updateSequenceSoundReferences } from "./sequenceFlow";
import {
  applySequence,
  exportSequenceSource,
  getSequenceDetails,
  getSequenceSource,
  prepareSequencePreview,
  setSequenceDraft,
} from "./sequenceHost";
import type { useDocumentScore } from "./useDocumentScore";
import type { useDocumentState } from "./useDocumentState";

/** Manage MML draft edits, apply/revert actions and transport selection. */
export function useDraftActions({
  archive,
  sound,
  player,
  draft,
  state,
  scoring,
  activeName,
  changedNotes,
  changed,
  onReload,
  setReveal,
  setPulse,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  draft: SequenceDraft;
  state: ReturnType<typeof useDocumentState>;
  scoring: ReturnType<typeof useDocumentScore>;
  activeName: string;
  changedNotes: Set<number>;
  changed: { changed: Set<number>; removed: Set<number> };
  onReload(): void;
  setReveal: React.Dispatch<React.SetStateAction<number>>;
  setPulse: React.Dispatch<React.SetStateAction<{ notes: ReadonlySet<number>; at: number } | null>>;
}) {
  const reportDirty = (): void => {
    const isDirty = draftChanged(draft);
    if (state.reported.current !== isDirty) {
      state.reported.current = isDirty;
      void setSequenceDraft(archive.id, sound.sound_id, isDirty).catch(reason => state.setError(reason));
    }
  };

  useEffect(() => {
    let active = true;

    void getSequenceDetails(archive.id, sound.sound_id)
      .then(details => {
        if (!active || !details || state.applying.current) {
          return;
        }

        const archiveChanged = details.fingerprint !== draft.document.details.fingerprint;
        if (archiveChanged && !draftChanged(draft)) {
          onReload();
        } else {
          state.setStale(archiveChanged);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [archive.id, archive.editRevision, sound.sound_id, draft, onReload]);

  function selectInPlayer(preservePlayback = false): void {
    const selected = state.focusSymbol;
    const name = selected === draft.entryLabel ? sound.name : `${sound.name} / ${activeName}`;

    player.selectSequence(
      archive.id,
      { ...sound, name },
      async () => {
        const result = await prepareSequencePreview(archive.id, sound.sound_id, {
          source: draft.text,
          entryLabel: draft.entryLabel,
          focusLabel: selected,
          fingerprint: draft.document.details.fingerprint!,
        });
        if (!result || "error" in result) {
          throw new Error(result && "error" in result ? result.error : ARCHIVE_CLOSED);
        }

        return {
          selection: { sequenceDraft: result.token },
          name: `${name}${draftChanged(draft) ? " (draft)" : ""}`,
        };
      },
      {
        focusLabel: selected,
        archiveEntry: selected === draft.entryLabel,
        preservePlayback,
        archiveName: sound.name,
      },
    );
  }

  async function keepDraft(): Promise<void> {
    try {
      const document = await getSequenceSource(archive.id, sound.sound_id);
      if (!document || "error" in document) {
        throw new Error(document ? document.error : ARCHIVE_CLOSED);
      }

      draft.document = document;
      draft.baseline = document.source;
      draft.baselineEntry = document.entryLabel;
      reportDirty();

      if (state.mounted.current) {
        state.setStale(false);
        state.setRevision(n => n + 1);
      }
    } catch (reason) {
      if (state.mounted.current) {
        state.setError(reason);
      }
    }
  }

  function onCodeUpdate(update: ViewUpdate): void {
    if (update.docChanged) {
      draft.text = update.state.doc.toString();
      if (state.entryAnchor.current) {
        state.entryAnchor.current.pos = update.changes.mapPos(state.entryAnchor.current.pos, 1);
      }

      scoring.scoreLines.follow(update.changes);
      state.setRevision(n => n + 1);
      scoring.setChecking(true);
      state.setError("");
      state.setNotice("");
      reportDirty();
      state.setJumpHistory(history => history.map(pos => update.changes.mapPos(pos, 1)));
    }

    if (update.selectionSet || update.docChanged) {
      const pos = update.state.selection.main.head;
      const line = update.state.doc.lineAt(pos);
      state.setCursor({ line: line.number, column: pos - line.from + 1 });

      if (update.selectionSet && !update.transactions.some(tr => tr.isUserEvent("select.score"))) {
        setReveal(n => n + 1);
      }
    }
  }

  function revert(): void {
    const editor = state.view.current;
    if (!editor) {
      return;
    }

    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: draft.baseline },
      annotations: allowSequenceEdit.of(true),
    });
    draft.entryLabel = draft.baselineEntry;
    draft.focusSymbol = draft.entryLabel;
    state.setFocusSymbol(draft.entryLabel);
    scoring.setChecking(true);
    reportDirty();
    state.setRevision(n => n + 1);
    state.setConfirmRevert(false);
  }

  function lineTrack(line: number): number {
    if (!scoring.model) {
      return 0;
    }

    const notes = scoring.model.lineNotes.get(scoring.toScore(line));

    return notes?.length
      ? scoring.model.score.notes[notes[0]!]!.track
      : (scoring.model.lineTracks.get(scoring.toScore(line))?.[0] ?? 0);
  }

  async function apply(): Promise<void> {
    if (state.busy || scoring.checking || !scoring.validation?.valid) {
      return;
    }

    state.setBusy(true);
    state.setError("");
    state.setNotice("");
    state.applying.current = true;
    const playing = player.getSnapshot();

    const lit = {
      notes: changedNotes,
      lines: new Map([...changed.changed].map(line => [line, lineTrack(line)] as const)),
    };

    const sent = { source: draft.text, entryLabel: draft.entryLabel };

    try {
      const result = await applySequence(archive.id, sound.sound_id, {
        ...sent,
        fingerprint: draft.document.details.fingerprint!,
      });
      if (!result || "error" in result) {
        throw new Error(result && "error" in result ? result.error : ARCHIVE_CLOSED);
      }

      // Preserve the user's MML comments, formatting and undo history. Only
      // refresh external sound references returned by the compiler.
      state.view.current?.dispatch({ effects: updateSequenceSoundReferences.of(result.soundReferences ?? []) });

      draft.document = { ...draft.document, ...result };
      draft.baseline = sent.source;
      draft.baselineEntry = sent.entryLabel;

      const now = player.getSnapshot();
      const here = now.documentId === archive.id && now.sound?.sound_id === sound.sound_id;
      const replay =
        here && (now.status === "playing" || now.status === "loading")
          ? { at: now.position, tracks: now.selection.tracks }
          : null;

      reportDirty();
      player.invalidateSound(archive.id, sound.sound_id);

      if (
        result.changed &&
        (here || (playing.documentId === archive.id && playing.sound?.sound_id === sound.sound_id))
      ) {
        selectInPlayer();
        if (replay) {
          void player.playSelectedSequence(replay.at, replay.tracks);
        }
      }

      if (state.mounted.current) {
        state.setStale(false);
        state.setRevision(n => n + 1);
        state.setNotice(result.changed ? APPLIED : CHECKED_UNCHANGED);

        if (result.changed) {
          state.setApplied(true);
          window.setTimeout(() => {
            if (state.mounted.current) {
              state.setApplied(false);
            }
          }, 1800);

          if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
            setPulse({ notes: lit.notes, at: performance.now() });
          }

          state.view.current?.dispatch({ effects: flashLines.of(lit.lines) });
          window.setTimeout(() => state.view.current?.dispatch({ effects: flashLines.of(new Map()) }), 1200);
        }
      }
    } catch (reason) {
      if (state.mounted.current) {
        state.setError(reason);
      }
    } finally {
      state.applying.current = false;
      if (state.mounted.current) {
        state.setBusy(false);
      }
    }
  }

  const exportSource = (): void => {
    void exportSequenceSource(archive.id, sound.sound_id, draft.text, draft.entryLabel).catch(reason =>
      state.setError(reason),
    );
  };

  return { reportDirty, selectInPlayer, keepDraft, onCodeUpdate, revert, apply, exportSource };
}

/** Return source lines of selected score notes when no code is selected. */
export function selectedScoreNoteLines(
  scoring: ReturnType<typeof useDocumentScore>,
  selectedNotes: ReadonlySet<number>,
  editor: EditorView,
): number[] | undefined {
  if (editor.state.selection.ranges.some(range => !range.empty) || !scoring.model || !selectedNotes.size) {
    return undefined;
  }

  return [...selectedNotes].flatMap(index => {
    const note = scoring.model!.score.notes[index];
    return note ? [scoring.toCurrent(note.line)] : [];
  });
}
