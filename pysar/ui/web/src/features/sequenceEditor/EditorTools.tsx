import type { RefObject } from "react";
import { KeyboardIcon, NotesIcon } from "../../ui/icons";
import { KEYBOARD_TITLE, notesTarget, notesTitle, transposeTitle, velocityTitle } from "./editorWords";
import styles from "./SequenceEditor.module.css";
import type { EditorLayout } from "./sequenceDrafts";

/**
 * The code's scope on the panel's tab bar: the shown sequence or the entire
 * file. The shown sequence can't be picked again while the entire file is
 * being checked.
 */
export function ScopeSelect({
  entireFile,
  checking,
  setScope,
}: {
  entireFile: boolean;
  checking: boolean;
  setScope(entire: boolean): void;
}) {
  return (
    <select
      className={styles.scopeSelect}
      aria-label="Code scope"
      value={entireFile ? "file" : "sequence"}
      onChange={event => setScope(event.target.value === "file")}
    >
      <option value="sequence" disabled={entireFile && checking}>
        This sequence
      </option>
      <option value="file">Entire file</option>
    </select>
  );
}

/** Switch between the score, the lower panel and both views. */
export function LayoutSwitch({ shown, setLayout }: { shown: EditorLayout; setLayout(layout: EditorLayout): void }) {
  const choices: [EditorLayout, string][] = [
    ["score", "Score"],
    ["both", "Both"],
    ["code", "Code"],
  ];
  return (
    <div className={styles.layout} role="group" aria-label="Layout">
      {choices.map(([layout, label]) => (
        <button key={layout} type="button" aria-pressed={shown === layout} onClick={() => setLayout(layout)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** The note lines that the Notes menu would edit. */
export interface NoteTarget {
  count: number;

  /** The note lines hold the notes picked in the score. */
  picked: boolean;

  /** The code has no selection. The menu edits the note line at the cursor. */
  cursor: boolean;
}

/** What the score bar's editing tools show, and the actions they run. */
export interface EditorToolsProps {
  busy: boolean;
  notesMenu: boolean;
  setNotesMenu: React.Dispatch<React.SetStateAction<boolean>>;
  notesRef: RefObject<HTMLDivElement | null>;
  noteTarget: NoteTarget | null;
  noteEdit: RefObject<(edit: "transpose" | "velocity", amount: number) => void>;
  keyboardOpen: boolean;
  toggleKeyboard(): void;
}

/**
 * Editing tools in the score bar: the Notes menu and the keyboard toggle.
 * Undo and redo run on Cmd/Ctrl+Z.
 */
export function EditorTools({
  busy,
  notesMenu,
  setNotesMenu,
  notesRef,
  noteTarget,
  noteEdit,
  keyboardOpen,
  toggleKeyboard,
}: EditorToolsProps) {
  return (
    <div className={styles.tools} role="toolbar" aria-label="Code">
      {/* Score selections also participate in these note edits. */}
      <div className={styles.menuWrap} ref={notesRef}>
        <button
          className={styles.toggle}
          aria-expanded={notesMenu}
          aria-haspopup="dialog"
          aria-label="Notes"
          data-open={notesMenu || undefined}
          onClick={() => setNotesMenu(open => !open)}
          title={notesTitle()}
        >
          <NotesIcon />
          <span className={styles.word}>Notes</span>
        </button>
        {notesMenu && noteTarget && (
          <div
            className={styles.menu}
            role="dialog"
            aria-label="Note edits"
            onKeyDown={event => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setNotesMenu(false);
              }
            }}
          >
            <p>{notesTarget(noteTarget)}</p>
            <div className={styles.menuRow}>
              <span>Transpose</span>
              {(
                [
                  [-12, "−12"],
                  [-1, "−1"],
                  [1, "+1"],
                  [12, "+12"],
                ] as const
              ).map(([by, text]) => (
                <button
                  key={by}
                  disabled={busy || !noteTarget.count}
                  title={transposeTitle(by)}
                  onClick={() => noteEdit.current("transpose", by)}
                >
                  {text}
                </button>
              ))}
            </div>
            <div className={styles.menuRow}>
              <span>Velocity</span>
              {(
                [
                  [0.8, "−20%"],
                  [0.9, "−10%"],
                  [1.1, "+10%"],
                  [1.25, "+25%"],
                ] as const
              ).map(([by, text]) => (
                <button
                  key={by}
                  disabled={busy || !noteTarget.count}
                  title={velocityTitle(by)}
                  onClick={() => noteEdit.current("velocity", by)}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <button
        className={styles.toggle}
        aria-pressed={keyboardOpen}
        aria-label="Keyboard"
        title={KEYBOARD_TITLE}
        onClick={toggleKeyboard}
      >
        <KeyboardIcon />
        <span className={styles.word}>Keyboard</span>
      </button>
    </div>
  );
}
