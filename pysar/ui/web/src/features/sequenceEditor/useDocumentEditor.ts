import { openSearchPanel } from "@codemirror/search";
import type { EditorView } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { SoundPlayer } from "../player/SoundPlayer";
import { NO_NOTES_TO_CHANGE, NOTES_OUT_OF_RANGE, VELOCITY_EXPRESSIONS } from "./editorWords";
import { scaleVelocity, transpose } from "./noteEdits";
import { useNoteEditing } from "./score/editing/useNoteEditing";
import { useAudition } from "./score/useAudition";
import { draftChanged, type SequenceDraft, type SequenceDrafts } from "./sequenceDrafts";
import { setSequenceDraft } from "./sequenceHost";
import { useDocumentScore } from "./useDocumentScore";
import { type EditorPanel, useDocumentState } from "./useDocumentState";
import { selectedScoreNoteLines, useDraftActions } from "./useDraftActions";
import { useDraftUndo } from "./useDraftUndo";
import { useEditorHighlights } from "./useEditorHighlights";
import { useEditorKeys } from "./useEditorKeys";
import { useCodeJumping, useEditorNavigation } from "./useEditorNavigation";
import { useEditorPresentation } from "./useEditorPresentation";
import { useEditorSplit } from "./useEditorSplit";
import { useEditorView } from "./useEditorView";
import { useNavigatorData } from "./useNavigatorData";

/** Coordinate a draft's code editor, piano-roll score and transport. */
export function useDocumentEditor({
  archive,
  sound,
  player,
  draft,
  drafts,
  onReload,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  draft: SequenceDraft;
  drafts: SequenceDrafts;
  onBack(): void;
  onOpen(sound: SoundRow): void;
  onReload(): void;
}) {
  const state = useDocumentState(archive, sound, draft, player);
  const dirty = draftChanged(draft);

  const reportDirty = (): void => {
    const isDirty = draftChanged(draft);
    if (state.reported.current !== isDirty) {
      state.reported.current = isDirty;
      void setSequenceDraft(archive.id, sound.sound_id, isDirty).catch(reason => state.setError(reason));
    }
  };

  const { jump, goToLabel } = useCodeJumping(state, draft);
  const scoring = useDocumentScore(archive, sound, draft, state, reportDirty, jump);

  const [selectedNotes, setSelectedNotes] = useState<ReadonlySet<number>>(new Set());
  const [reveal, setReveal] = useState(0);
  const [changed, setChanged] = useState<{ changed: Set<number>; removed: Set<number> }>({
    changed: new Set(),
    removed: new Set(),
  });
  const [pulse, setPulse] = useState<{ notes: ReadonlySet<number>; at: number } | null>(null);

  const lastModel = useRef(scoring.model);
  useEffect(() => {
    if (
      lastModel.current &&
      scoring.model &&
      lastModel.current.score.notes.length !== scoring.model.score.notes.length
    ) {
      setSelectedNotes(new Set());
    }
    lastModel.current = scoring.model;
  }, [scoring.model]);

  function chooseFocus(symbol: string): void {
    if (symbol === (draft.focusSymbol ?? draft.entryLabel)) {
      return;
    }

    draft.focusSymbol = symbol;
    state.setFocusSymbol(symbol);
    scoring.setChecking(true);
    state.setNotice("");
  }

  function selectNotes(notes: number[], mode: "replace" | "toggle" | "add"): void {
    setSelectedNotes(old => {
      if (mode === "replace") {
        return new Set(notes);
      }

      const next = new Set(old);
      for (const note of notes) {
        if (mode === "toggle" && next.has(note)) {
          next.delete(note);
        } else {
          next.add(note);
        }
      }

      return next;
    });
  }

  const navigation = useNavigatorData({ ...scoring, draft, view: state.view, focusSymbol: state.focusSymbol, sound });
  const activeLabel = navigation.allLabels.find(label => label.symbol === state.focusSymbol);
  const activeName = activeLabel?.name ?? state.focusSymbol.split("::").at(-1)!;

  const { changedNotes, cursorNotes } = useEditorHighlights({
    ...state,
    ...scoring,
    draft,
    setChanged,
    selectedNotes,
    changed,
    player,
    archive,
    sound,
  });

  const { selectInPlayer, keepDraft, onCodeUpdate, revert, apply, exportSource } = useDraftActions({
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
  });

  const play = useRef<(line: number) => Promise<void>>(async () => {});
  const noteEdit = useRef<(edit: "transpose" | "velocity", amount: number) => void>(() => {});
  useEditorView({ ...state, draft, play, noteEdit, goToLabel, chooseFocus, jump, onUpdate: onCodeUpdate });

  const audition = useAudition(archive.id, sound.sound_id, state.focusSymbol, archive.editRevision, message =>
    state.setError(message),
  );

  const noteEditing = useNoteEditing({
    editor: () => state.view.current,
    model: scoring.model,
    status: scoring.score.status,
    scoreText: () => scoring.scoreText.current,
    dialect: draft.document.dialect,
    selected: selectedNotes,
    select: setSelectedNotes,
  });

  async function playFrom(at: number, tracks?: number[]): Promise<void> {
    if (
      state.busy ||
      scoring.checking ||
      !scoring.validation?.valid ||
      !scoring.validation.flow?.labels.some(label => label.symbol === state.focusSymbol)
    ) {
      return;
    }

    selectInPlayer();
    await player.playSelectedSequence(at, tracks);
  }

  play.current = line => {
    const { model } = scoring;
    const notes = model?.lineNotes.get(scoring.toScore(line))?.map(index => model.score.notes[index]!.at) ?? [];
    return playFrom(notes.length ? Math.max(0, Math.min(...notes) - 0.05) : 0);
  };

  const noteLines = (editor: EditorView): number[] | undefined =>
    selectedScoreNoteLines(scoring, selectedNotes, editor);

  noteEdit.current = (edit, amount) => {
    const editor = state.view.current;
    if (!editor || state.busy || editor.state.readOnly) {
      return;
    }

    const lines = noteLines(editor);
    const result = edit === "transpose" ? transpose(editor, amount, lines) : scaleVelocity(editor, amount, lines);
    if (!result.changed) {
      state.setNotice(
        result.skipped ? (edit === "transpose" ? NOTES_OUT_OF_RANGE : VELOCITY_EXPRESSIONS) : NO_NOTES_TO_CHANGE,
      );
    }
  };

  const lastSelectedFocus = useRef<string | null>(null);
  useEffect(() => {
    selectInPlayer(lastSelectedFocus.current === null || lastSelectedFocus.current === state.focusSymbol);
    lastSelectedFocus.current = state.focusSymbol;
  }, [archive.id, sound.sound_id, player, draft, state.focusSymbol]);

  const split = useEditorSplit(draft, scoring.model, scoring.score.status);
  useEditorKeys(state.setPalette, noteEdit, () => split.body.current);
  useDraftUndo(() => state.view.current);

  const problems = scoring.validation?.diagnostics ?? [];
  const errors = problems.filter(problem => problem.severity === "error").length;
  const entryExists = navigation.labels.some(label => label.public && label.name === draft.entryLabel);
  const canApply = !state.busy && !scoring.checking && Boolean(scoring.validation?.valid) && entryExists;
  const startLabels = navigation.labels.filter(label => label.public).map(label => label.name);

  const presentation = useEditorPresentation({
    ...scoring,
    drafts,
    archive,
    draft,
    state,
    cursorNotes,
    sound,
    dirty,
    changed,
    jump,
    navigation,
    errors,
    problems,
    startLabels,
    entryExists,
    noteLines,
  });

  const openPanel = (tab: EditorPanel): void => {
    if (split.shown === "score") {
      split.setLayout("both");
    }
    state.setPanel(tab);
  };

  const find = (): void => {
    openPanel("code");
    if (state.view.current) {
      openSearchPanel(state.view.current);
    }
  };

  const commands = useEditorNavigation({
    state,
    draft,
    navigation,
    jump,
    chooseFocus,
    reportDirty,
    split,
    selectNotes,
    scoring,
  });

  return {
    presentation,
    commands,
    scoring,
    split,
    navigation,
    state,
    dirty,
    jump,
    selectedNotes,
    reveal,
    pulse,
    changedNotes,
    cursorNotes,
    selectNotes,
    audition,
    noteEditing,
    playFrom,
    apply,
    revert,
    problems,
    errors,
    canApply,
    startLabels,
    activeLabel,
    activeName,
    noteEdit,
    find,
    exportSource,
    openPanel,
    toggleKeyboard: () => state.setKeyboardOpen(!state.keyboardOpen),
    keepDraft,
  };
}
