// Line, label and track navigation hooks for the sequence editor.

import { EditorView } from "@codemirror/view";
import { useRef } from "react";
import type { SequenceFlowLabel } from "../../../shared/sequences";
import type { NavLabel, NavTrack } from "./navigatorTypes";
import { flashLines } from "./score/codeSync";
import type { SequenceDraft } from "./sequenceDrafts";
import { inSequenceView, sequenceFlowState, showEntireSequenceFile } from "./sequenceFlow";
import type { useDocumentScore } from "./useDocumentScore";
import type { useDocumentState } from "./useDocumentState";
import type { useEditorSplit } from "./useEditorSplit";
import { QUIET_MS } from "./useEditorView";
import type { useNavigatorData } from "./useNavigatorData";

/** Move the CodeMirror cursor to a 1-based line and follow label targets. */
export function useCodeJumping(state: ReturnType<typeof useDocumentState>, draft: SequenceDraft) {
  function jump(line: number, focus = true): void {
    const editor = state.view.current;
    if (!editor) {
      return;
    }

    const target = editor.state.doc.line(Math.max(1, Math.min(line, editor.state.doc.lines)));
    const outside = !inSequenceView(editor.state, target.from);
    if (outside) {
      state.setEntireFile(true);
      draft.entireFile = true;
    }

    editor.dispatch({
      selection: { anchor: target.from + (focus ? 0 : /^\s*/.exec(target.text)![0].length) },
      userEvent: focus ? "select" : "select.score",
      effects: [
        EditorView.scrollIntoView(target.from, { y: focus ? "center" : "nearest", yMargin: 60 }),
        ...(outside ? [showEntireSequenceFile.of(true)] : []),
      ],
    });

    if (focus) {
      editor.focus();
    }
  }

  function goToLabel(editor: EditorView, pos: number): boolean {
    const range = editor.state.wordAt(pos);
    if (!range) {
      return false;
    }

    const word = editor.state.sliceDoc(range.from, range.to);
    const labels = editor.state.field(sequenceFlowState).labels;

    // Prefer a public label of that name or a local label under the enclosing
    // public label. Otherwise jump to the sole matching label if unambiguous.
    const scope = labels.filter(label => label.public && label.pos <= pos).at(-1)?.name;
    const named = labels.filter(label => label.name === word);
    const target =
      named.find(label => label.public || label.symbol === `${scope}::${word}`) ??
      (named.length === 1 ? named[0] : undefined);
    if (!target || target.pos === editor.state.doc.lineAt(pos).from) {
      return false;
    }

    state.setJumpHistory(history => [...history.slice(-31), pos]);
    jump(editor.state.doc.lineAt(target.pos).number);

    return true;
  }

  return { jump, goToLabel };
}

/** Build outline, scope, palette and track navigation commands. */
export function useEditorNavigation({
  state,
  draft,
  navigation,
  jump,
  chooseFocus,
  reportDirty,
  split,
  selectNotes,
  scoring,
}: {
  state: ReturnType<typeof useDocumentState>;
  draft: SequenceDraft;
  navigation: ReturnType<typeof useNavigatorData>;
  jump(line: number, focus?: boolean): void;
  chooseFocus(symbol: string): void;
  reportDirty(): void;
  split: ReturnType<typeof useEditorSplit>;
  selectNotes(notes: number[], mode: "replace" | "toggle" | "add"): void;
  scoring: ReturnType<typeof useDocumentScore>;
}) {
  const navigatorFlash = useRef(0);

  function showLine(line: number, focus: boolean): void {
    const editor = state.view.current;
    if (!editor) {
      return;
    }

    const target = editor.state.doc.line(Math.max(1, Math.min(line, editor.state.doc.lines)));
    const outside = !inSequenceView(editor.state, target.from);
    if (outside) {
      state.setEntireFile(true);
      draft.entireFile = true;
    }

    state.following.current.quietUntil = performance.now() + QUIET_MS;
    editor.dispatch({
      selection: { anchor: target.from },
      userEvent: "select.navigator",
      effects: [
        EditorView.scrollIntoView(target.from, { y: "start", yMargin: 56 }),
        ...(outside ? [showEntireSequenceFile.of(true)] : []),
      ],
    });

    if (focus) {
      editor.focus();
    }
  }

  function navigateLine(line: number, focus: boolean, track = 0): void {
    const editor = state.view.current;
    if (!editor) {
      return;
    }

    if (split.layout === "score" && focus) {
      split.setLayout("both");
    }

    showLine(line, focus);
    const number = Math.max(1, Math.min(line, editor.state.doc.lines));
    window.clearTimeout(navigatorFlash.current);
    editor.dispatch({ effects: flashLines.of(new Map([[number, track]])) });
    navigatorFlash.current = window.setTimeout(
      () => state.view.current?.dispatch({ effects: flashLines.of(new Map()) }),
      1200,
    );
  }

  function setScope(entire: boolean): void {
    state.setEntireFile(entire);
    draft.entireFile = entire;
    state.view.current?.dispatch({ effects: showEntireSequenceFile.of(entire) });

    if (!entire) {
      const entry = navigation.flow?.labels.find(label => label.symbol === state.focusSymbol);
      if (entry && state.view.current) {
        jump(state.view.current.state.doc.lineAt(entry.pos).number);
      }
    }
  }

  function chooseEntry(name: string): void {
    chooseFocus(name);
    draft.entryLabel = name;
    reportDirty();
    state.setRevision(n => n + 1);
    state.setNotice("");

    if (!state.entireFile) {
      const label = navigation.flow?.labels.find(item => item.symbol === name);
      if (label && state.view.current) {
        jump(state.view.current.state.doc.lineAt(label.pos).number);
      }
    }
  }

  function pickLabel(label: SequenceFlowLabel): void {
    state.setPalette(false);
    if (split.layout === "score") {
      split.setLayout("both");
    }

    if (state.entireFile || label.included) {
      if (state.entireFile) {
        chooseFocus(label.symbol);
      }
      jump(label.line);
      return;
    }

    state.pendingJump.current = label.line;
    chooseFocus(label.symbol);
  }

  const navigateLabel = (label: NavLabel, focus: boolean): void =>
    navigateLine(label.line, focus, navigation.labelTracks.get(label.symbol)?.[0] ?? 0);

  function restart(): void {
    const label = navigation.allLabels.find(each => each.public && each.name === draft.entryLabel);
    chooseFocus(draft.entryLabel);
    if (!label) {
      return;
    }

    if (state.entireFile || label.included) {
      navigateLine(label.line, false);
    } else {
      state.pendingJump.current = label.line;
    }
  }

  function navigateTrack(track: NavTrack, how: { pick: boolean; focus: boolean }): void {
    const line = track.label?.line ?? track.line;
    if (how.pick) {
      if (split.layout === "score" && how.focus) {
        split.setLayout("both");
      }
      selectNotes(scoring.model?.byTrack.get(track.track)?.notes ?? [], "replace");
    }

    if (line) {
      showLine(line, how.focus);
    }
  }

  return { setScope, chooseEntry, pickLabel, navigateLine, navigateLabel, restart, navigateTrack };
}
