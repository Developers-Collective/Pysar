import { EditorView } from "@codemirror/view";
import { useRef } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { SequenceDiagnostic, SequenceValidation, SequenceVocabulary } from "../../../shared/sequences";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { useSidebarAccess } from "../../ui/sidebar/Sidebar";
import { draftNote, editorReadouts } from "./editorStatusWords";
import { applyHint as applyHintOf, validationLabel as validationLabelOf } from "./editorWords";
import { selectedNoteCount } from "./noteEdits";
import { keyOf } from "./score/editing/mmlLines";
import { barOf } from "./score/scoreLinesModel";
import type { ScoreModel } from "./score/scoreModel";
import { openDraftsOf, type SequenceDraft, type SequenceDrafts } from "./sequenceDrafts";
import { sequenceFileName } from "./sequenceFacts";
import { useDocumentState } from "./useDocumentState";
import { useNavigatorData } from "./useNavigatorData";

const COMMAND_SUFFIXES = /_(?:if|r|v|t|tr|tv)$/;

function commandHint(vocabulary: SequenceVocabulary | undefined, line: string): string {
  const code = line.replace(/(?:;|(?:^|\s)#).*$/, "").trim();
  if (!vocabulary || !code || code.endsWith(":")) {
    return "";
  }

  let word = code.split(/[\s,]/)[0]!.toLowerCase();

  for (;;) {
    const name = vocabulary.aliases[word] ?? word;
    const command = vocabulary.commands.find(item => item.name === name);
    const found = command ?? (keyOf(word) !== null ? { name: "note", ...vocabulary.note } : null);
    if (found) {
      return `${found.name}${found.arguments.length ? ` ${found.arguments.join(", ")}` : ""}${
        found.suffixes.length ? ` (${found.suffixes.join(" ")})` : ""
      }`;
    }

    if (!COMMAND_SUFFIXES.test(word)) {
      return "";
    }

    word = word.replace(COMMAND_SUFFIXES, "");
  }
}

interface EditorPresentationOptions {
  drafts: SequenceDrafts;
  archive: ArchiveDocument;
  draft: SequenceDraft;
  state: ReturnType<typeof useDocumentState>;
  cursorNotes: Set<number>;
  model: ScoreModel | null;
  sound: SoundRow;
  dirty: boolean;
  changed: { changed: Set<number>; removed: Set<number> };
  jump: (line: number, focus?: boolean) => void;
  navigation: ReturnType<typeof useNavigatorData>;
  checking: boolean;
  validation: SequenceValidation | null;
  errors: number;
  problems: SequenceDiagnostic[];
  startLabels: string[];
  entryExists: boolean;
  noteLines: (editor: EditorView) => number[] | undefined;
}

/** Derive editor readouts and publish them to the window status bar. */
export function useEditorPresentation({
  drafts,
  archive,
  draft,
  state,
  cursorNotes,
  model,
  sound,
  dirty,
  changed,
  jump,
  navigation,
  checking,
  validation,
  errors,
  problems,
  startLabels,
  entryExists,
  noteLines,
}: EditorPresentationOptions) {
  const openDrafts = openDraftsOf(drafts, archive.id);
  const details = draft.document.details;
  const fileName = sequenceFileName(details);
  const cursorLine =
    state.view.current && state.cursor.line <= state.view.current.state.doc.lines
      ? state.view.current.state.doc.line(state.cursor.line).text
      : "";
  const hint = commandHint(draft.document.vocabulary, cursorLine);
  const plays =
    cursorNotes.size && model
      ? (() => {
          const notes = [...cursorNotes].map(index => model.score.notes[index]!).sort((a, b) => a.at - b.at);
          return { count: notes.length, bar: barOf(model, notes[0]!.at) };
        })()
      : null;
  useViewStatus(archive.id, {
    selection: { id: sound.sound_id, name: sound.name },
    counts: [],
    hints: [],
    note: draftNote(dirty, changed.changed.size),
    readouts: editorReadouts({
      line: state.cursor.line,
      column: state.cursor.column,
      dialect: draft.document.dialect,
      command: hint || undefined,
      plays,
      back: state.jumpHistory.length
        ? () => {
            const editor = state.view.current;
            const pos = state.jumpHistory.at(-1)!;
            state.setJumpHistory(history => history.slice(0, -1));
            if (editor) {
              jump(editor.state.doc.lineAt(Math.min(pos, editor.state.doc.length)).number);
            }
          }
        : undefined,
    }),
  });
  const references =
    state.referenceSymbol && navigation.flow?.valid ? navigation.flow.references.get(state.referenceSymbol) : null;
  const canPlay =
    !state.busy &&
    !checking &&
    Boolean(validation?.valid) &&
    Boolean(validation?.flow?.labels.some(label => label.symbol === state.focusSymbol));
  const validationLabel = validationLabelOf({
    busy: state.busy,
    checking,
    checked: Boolean(validation),
    errors,
    warnings: problems.length,
  });
  const entryMissing = !startLabels.includes(draft.entryLabel);
  const applyHint = applyHintOf({
    dirty,
    busy: state.busy,
    checking,
    valid: Boolean(validation?.valid),
    entryExists,
    entryLabel: draft.entryLabel,
  });

  // On the DS an SSAR's MML is the whole archive with every sound in it.
  const sequenceArchive = details.file?.kind === "SSAR";
  const noteTarget =
    state.notesMenu && state.view.current
      ? (() => {
          const lines = noteLines(state.view.current);
          return {
            count: selectedNoteCount(state.view.current, lines),
            picked: Boolean(lines),
            cursor: !lines && state.view.current.state.selection.ranges.every(range => range.empty),
          };
        })()
      : null;
  const fileSounds = details.file?.sounds.length ?? 0;
  const access = useSidebarAccess("left");
  const startsAt = useRef<HTMLSelectElement>(null);

  return {
    references,
    changedLines: changed.changed.size,
    noteTarget,
    sequenceArchive,
    openDrafts,
    details,
    fileName,
    canPlay,
    validationLabel,
    entryMissing,
    applyHint,
    fileSounds,
    access,
    startsAt,
  };
}
