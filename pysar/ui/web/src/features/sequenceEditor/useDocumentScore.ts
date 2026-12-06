// Live MML draft validation, start-label rename tracking and score mapping.

import { setDiagnostics } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { SequenceValidation } from "../../../shared/sequences";
import { errorMessage } from "../../core/common";
import { COMPILER_UNAVAILABLE, mmlErrors } from "./editorWords";
import { setInlineDiagnostics } from "./score/codeSync";
import { defaultScorePrefs } from "./score/scoreViewTypes";
import { type ScoreRequest, useSequenceScore } from "./score/useSequenceScore";
import type { SequenceDraft } from "./sequenceDrafts";
import { LABEL_LINE, updateSequenceFlow } from "./sequenceFlow";
import { validateSequence } from "./sequenceHost";
import type { useDocumentState } from "./useDocumentState";
import { type ScoreLineMapping, useScoreLineMapping } from "./useScoreLineMapping";

function followDraftEntry(
  state: ReturnType<typeof useDocumentState>,
  draft: SequenceDraft,
  reportDirty: () => void,
  setChecking: (checking: boolean) => void,
  editor: EditorView,
  result: SequenceValidation,
): boolean {
  const names = new Set(result.labels.filter(label => label.public).map(label => label.name));
  const known = state.knownLabels.current;
  state.knownLabels.current = names;

  const found = result.labels.find(label => label.public && label.name === draft.entryLabel);
  if (found) {
    if (found.line >= 1 && found.line <= editor.state.doc.lines) {
      state.entryAnchor.current = {
        name: found.name,
        pos: editor.state.doc.line(found.line).from,
      };
    }

    return false;
  }

  const anchor = state.entryAnchor.current;
  if (!anchor || anchor.name !== draft.entryLabel || anchor.pos > editor.state.doc.length) {
    return false;
  }

  const renamed = LABEL_LINE.exec(editor.state.doc.lineAt(anchor.pos).text)?.[1];

  // Only treat brand-new label names as renames. Existing names belong to
  // another label already in the file.
  if (!renamed || !names.has(renamed) || known?.has(renamed)) {
    return false;
  }

  const old = draft.entryLabel;
  state.entryAnchor.current = { name: renamed, pos: anchor.pos };
  draft.entryLabel = renamed;
  reportDirty();
  state.setEntryFollowed(n => n + 1);

  if ((draft.focusSymbol ?? old) !== old) {
    return false;
  }

  draft.focusSymbol = renamed;
  state.setFocusSymbol(renamed);
  setChecking(true);

  return true;
}

function applyValidationResult(
  editor: EditorView,
  result: SequenceValidation,
  text: string,
  draft: SequenceDraft,
  state: ReturnType<typeof useDocumentState>,
  scoreLines: ScoreLineMapping,
  setScoreRequest: React.Dispatch<React.SetStateAction<ScoreRequest | null>>,
  reportDirty: () => void,
  setChecking: (checking: boolean) => void,
  jump: (line: number, focus?: boolean) => void,
): void {
  const refocused = followDraftEntry(state, draft, reportDirty, setChecking, editor, result);
  if (result.valid && result.flow && !refocused) {
    editor.dispatch({ effects: updateSequenceFlow.of(result.flow) });
  }

  editor.dispatch(
    setDiagnostics(
      editor.state,
      result.diagnostics.map(diagnostic => {
        const line = editor.state.doc.line(Math.max(1, Math.min(diagnostic.line, editor.state.doc.lines)));
        const from = Math.min(line.to, line.from + (diagnostic.column ?? 1) - 1);
        const to = diagnostic.endColumn ? Math.min(line.to, line.from + diagnostic.endColumn - 1) : line.to;

        return { from, to: Math.max(from, to), severity: diagnostic.severity, message: diagnostic.message };
      }),
    ),
  );

  editor.dispatch({
    effects: setInlineDiagnostics.of(
      result.diagnostics.map(each => ({
        line: each.line,
        message: each.message,
        severity: each.severity,
      })),
    ),
  });

  const fingerprint = draft.document.details.fingerprint;
  if (!result.valid) {
    setScoreRequest(null);
  } else if (fingerprint && !refocused) {
    scoreLines.track(text);
    setScoreRequest(old =>
      old &&
      old.source === text &&
      old.focusLabel === state.focusSymbol &&
      old.entryLabel === draft.entryLabel &&
      old.fingerprint === fingerprint
        ? old
        : { source: text, fingerprint, entryLabel: draft.entryLabel, focusLabel: state.focusSymbol },
    );
  }

  if (state.pendingJump.current !== null && result.valid) {
    const line = state.pendingJump.current;
    state.pendingJump.current = null;
    jump(line);
  }
}

/** Validate the MML draft and map its lines onto the rendered score. */
export function useDocumentScore(
  archive: ArchiveDocument,
  sound: SoundRow,
  draft: SequenceDraft,
  state: ReturnType<typeof useDocumentState>,
  reportDirty: () => void,
  jump: (line: number, focus?: boolean) => void,
) {
  const [validation, setValidation] = useState<SequenceValidation | null>(null);
  const [checking, setChecking] = useState(true);
  const validatedText = useRef<string | null>(null);

  const [scoreRequest, setScoreRequest] = useState<ScoreRequest | null>(() =>
    draft.document.details.fingerprint
      ? {
          source: draft.text,
          fingerprint: draft.document.details.fingerprint,
          entryLabel: draft.entryLabel,
          focusLabel: state.focusSymbol,
        }
      : null,
  );

  const [prefs] = useState(() => (draft.scorePrefs ??= defaultScorePrefs()));
  const [followCode, setFollowCode] = useState(() => draft.followCode ?? prefs.follow ?? true);
  state.following.current.on = followCode;

  const setFollow = (on: boolean): void => {
    draft.followCode = on;
    prefs.follow = on;
    setFollowCode(on);
  };

  const publicLabels = () =>
    new Set(
      (validation?.labels ?? [])
        .filter(label => label.public)
        .map(label => label.name)
        .concat(draft.document.details.labels),
    );

  const errorDiagnostics = (validation?.diagnostics ?? []).filter(problem => problem.severity === "error");
  const score = useSequenceScore(
    archive.id,
    sound.sound_id,
    scoreRequest,
    archive.editRevision,
    publicLabels,
    errorDiagnostics.length ? mmlErrors(errorDiagnostics.length) : "",
  );

  const scoreLines = useScoreLineMapping(draft, score, state.view);
  const latestAccepted = useRef<(editor: EditorView, result: SequenceValidation, text: string) => void>(() => {});
  latestAccepted.current = (editor, result, text) =>
    applyValidationResult(
      editor,
      result,
      text,
      draft,
      state,
      scoreLines,
      setScoreRequest,
      reportDirty,
      setChecking,
      jump,
    );

  useEffect(() => {
    let active = true;
    let retryTimer = 0;
    const text = draft.text;

    const check = (attempt: number): void => {
      void validateSequence(archive.id, sound.sound_id, text, state.focusSymbol)
        .then(result => {
          if (!active || !state.view.current) {
            return;
          }

          if (!result) {
            throw new Error(COMPILER_UNAVAILABLE);
          }

          // Retry when another window's editor superseded our compiler request.
          if (result.superseded) {
            if (attempt < 8) {
              retryTimer = window.setTimeout(() => check(attempt + 1), 150 * (attempt + 1));
            } else {
              setChecking(false);
              setValidation(null);
            }
            return;
          }

          validatedText.current = text;
          setValidation(result);
          setChecking(false);
          latestAccepted.current(state.view.current, result, text);
        })
        .catch(reason => {
          if (active) {
            setChecking(false);
            setValidation(null);
            state.setError(errorMessage(reason));
          }
        });
    };

    const timer = window.setTimeout(() => check(0), validatedText.current === text ? 50 : 350);

    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearTimeout(retryTimer);
    };
  }, [archive.id, sound.sound_id, draft, state.revision, state.focusSymbol]);

  return {
    setChecking,
    model: score.model,
    scoreLines,
    setScoreRequest,
    scoreText: scoreLines.scoreText,
    toCurrent: scoreLines.toCurrent,
    mapping: scoreLines.mapping,
    toScore: scoreLines.toScore,
    prefs,
    score,
    checking,
    validation,
    followCode,
    setFollow,
  };
}
