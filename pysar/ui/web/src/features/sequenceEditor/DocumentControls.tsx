import type { ArchiveDocument } from "../../../shared/archives";
import { count } from "../../core/wording/words";
import { ExportIcon, FindIcon } from "../../ui/icons";
import { EditorTools, ScopeSelect } from "./EditorTools";
import { ARCHIVE_STALE, exportTitle, FIND_TITLE, KEEP_ARCHIVE_TITLE, KEEP_TITLE, STALE } from "./editorWords";
import styles from "./SequenceEditor.module.css";
import type { useDocumentEditor } from "./useDocumentEditor";
import type { EditorPanel } from "./useDocumentState";

interface ControlProps {
  editor: ReturnType<typeof useDocumentEditor>;
}

/** Show document editing controls in the score toolbar. */
export function DocumentTools({ editor }: ControlProps) {
  return (
    <EditorTools
      busy={editor.state.busy}
      notesMenu={editor.state.notesMenu}
      setNotesMenu={editor.state.setNotesMenu}
      notesRef={editor.state.notesRef}
      noteTarget={editor.presentation.noteTarget}
      noteEdit={editor.noteEdit}
      keyboardOpen={editor.state.keyboardOpen}
      toggleKeyboard={editor.toggleKeyboard}
    />
  );
}

const TABS: [EditorPanel, string][] = [
  ["code", "Code"],
  ["problems", "Problems"],
  ["references", "References"],
];

/**
 * The tab bar of the panel under the score: Code, Problems and References.
 * The code's scope, Find and Export sit at its end. They act on the code.
 */
export function PanelTabs({ editor, platform }: ControlProps & { platform: ArchiveDocument["platform"] }) {
  const shown = editor.state.panel;

  return (
    <div className={styles.panelTabs}>
      <div className={styles.tabList} role="tablist" aria-label="Panel">
        {TABS.map(([tab, label]) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={shown === tab}
            className={styles.panelTab}
            onClick={() => editor.openPanel(tab)}
          >
            {label}
            {tab === "problems" && <span className={styles.tabCount}>{count(editor.problems.length)}</span>}
          </button>
        ))}
      </div>
      <div className={styles.panelTools}>
        <ScopeSelect
          entireFile={editor.state.entireFile}
          checking={editor.scoring.checking}
          setScope={editor.commands.setScope}
        />
        <button className={styles.icon} aria-label="Find" title={FIND_TITLE()} onClick={editor.find}>
          <FindIcon />
        </button>
        <button
          className={styles.icon}
          aria-label="Export…"
          title={exportTitle(platform)}
          onClick={editor.exportSource}
        >
          <ExportIcon />
        </button>
      </div>
    </div>
  );
}

/**
 * A banner that offers Keep draft and Discard draft. It shows when the
 * archive's version of the sequence changed after the draft was opened.
 */
export function DraftStaleNotice({ editor, onReload }: ControlProps & { onReload(): void }) {
  return (
    editor.state.stale &&
    (editor.presentation.sequenceArchive ? (
      // The sounds of an SSAR share one source file. Applying a kept draft
      // would revert the edits made to the SSAR's other sounds in the meantime.
      <div className={styles.confirm} role="alert" data-archive data-score-banner>
        <span>{ARCHIVE_STALE}</span>
        <button className={styles.primary} onClick={onReload}>
          Discard draft
        </button>
        <button
          onClick={() => {
            void editor.keepDraft();
          }}
          title={KEEP_ARCHIVE_TITLE}
        >
          Keep draft
        </button>
      </div>
    ) : (
      <div className={styles.confirm} role="alert" data-score-banner>
        <span>{STALE}</span>
        <button
          onClick={() => {
            void editor.keepDraft();
          }}
          title={KEEP_TITLE}
        >
          Keep draft
        </button>
        <button onClick={onReload}>Discard draft</button>
      </div>
    ))
  );
}
