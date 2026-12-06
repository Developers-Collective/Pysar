// The tabs of the panel under the score that list things to go to: a
// label's references and the draft's problems. A picked row shows its line
// in the code and switches back to the Code tab.

import type { SoundRow } from "../../../shared/archives";
import {
  CHECKING_REFERENCES,
  FIX_TO_REFERENCE,
  LABEL_MISSING,
  NO_ISSUES,
  NO_REFERENCES,
  PICK_REFERENCES,
  referenceCount,
  referenceLine,
  referencesLabel,
} from "./editorWords";
import styles from "./SequenceEditor.module.css";
import type { useDocumentEditor } from "./useDocumentEditor";

interface PanelProps {
  editor: ReturnType<typeof useDocumentEditor>;
}

/**
 * The References tab: the sounds and the commands that reach the label whose
 * references were asked for in the code. A sound opens in the editor.
 */
export function ReferencesPanel({ editor, onOpen }: PanelProps & { onOpen(sound: SoundRow): void }) {
  const { references } = editor.presentation;

  return (
    <section
      className={styles.referencePanel}
      aria-label={editor.state.referenceSymbol ? referencesLabel(editor.state.referenceSymbol) : "References"}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.stopPropagation();
          editor.state.setReferenceSymbol(null);
          editor.state.view.current?.focus();
        }
      }}
    >
      {!editor.state.referenceSymbol ? (
        <p>{PICK_REFERENCES}</p>
      ) : (
        <>
          <header>
            <strong>
              {references
                ? referenceCount(references.sounds.length + references.commands.length)
                : editor.scoring.checking
                  ? CHECKING_REFERENCES
                  : "References unavailable"}
            </strong>
            <span title={editor.state.referenceSymbol}>{editor.state.referenceSymbol}</span>
            <button
              aria-label="Close references"
              onClick={() => {
                editor.state.setReferenceSymbol(null);
                editor.state.view.current?.focus();
              }}
            >
              ×
            </button>
          </header>
          <div className={styles.referenceList}>
            {references?.sounds.map(item => (
              <button
                key={`sound-${item.soundId}`}
                onClick={() => {
                  editor.state.setReferenceSymbol(null);
                  onOpen({
                    sound_id: item.soundId,
                    name: item.name,
                    sound_type: "SEQ",
                    group_name: null,
                    player_index: item.playerId,
                  });
                }}
              >
                <small>Sound {item.soundId}</small>
                <span>{item.name}</span>
                <small>Archive entry</small>
              </button>
            ))}
            {/* A picked line shows in the code, so the code's tab comes back */}
            {references?.commands.map(edge => (
              <button
                key={`source-${edge.from}`}
                onClick={() => {
                  editor.state.setJumpHistory(history => [...history.slice(-31), references.label.pos]);
                  editor.state.setPanel("code");
                  editor.jump(editor.state.view.current!.state.doc.lineAt(edge.from).number);
                }}
              >
                <small>
                  {referenceLine(
                    edge.kind === "call" ? "Call" : edge.kind === "track" ? `Track ${edge.track}` : "Jump",
                    editor.state.view.current!.state.doc.lineAt(edge.from).number,
                  )}
                </small>
                <span>{editor.state.view.current!.state.doc.lineAt(edge.from).text.trim()}</span>
                <small>{edge.conditional ? "Conditional" : "Source"}</small>
              </button>
            ))}
            {references && !references.sounds.length && !references.commands.length && <p>{NO_REFERENCES}</p>}
            {!references && !editor.scoring.checking && (
              <p>{editor.scoring.validation?.valid ? LABEL_MISSING : FIX_TO_REFERENCE}</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** List the draft's errors and warnings with links to their source lines. */
export function ProblemsPanel({ editor }: PanelProps) {
  return (
    <div className={styles.problems} role="region" aria-label="Sequence diagnostics">
      {!editor.problems.length ? (
        <p>{NO_ISSUES}</p>
      ) : (
        editor.problems.map((problem, i) => (
          <button
            key={i}
            data-error={problem.severity === "error"}
            onClick={() => {
              editor.state.setPanel("code");
              editor.jump(problem.line);
            }}
          >
            <span>
              {problem.severity === "error" ? "●" : "△"}
              {" Line "}
              {problem.line}
              {problem.column ? `:${problem.column}` : ""}
            </span>
            {problem.message}
          </button>
        ))
      )}
    </div>
  );
}
