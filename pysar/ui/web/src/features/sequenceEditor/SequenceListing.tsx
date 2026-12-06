import { defaultKeymap } from "@codemirror/commands";
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from "@codemirror/search";
import { EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ArchiveDocument, SoundRow } from "../../../shared/archives";
import type { SequenceSource } from "../../../shared/sequences";
import { count } from "../../core/wording/words";
import { useViewStatus } from "../../core/workspace/viewStatus";
import { ChevronLeftIcon, ExportIcon, FindIcon, PlaybackIcon } from "../../ui/icons";
import { ErrorDetails, useInlineError } from "../../ui/notify/ErrorDetails";
import { SidebarTakeover } from "../../ui/sidebar/Sidebar";
import { ToolbarTakeover } from "../../ui/toolbar/ToolbarPlace";
import type { SoundPlayer } from "../player/SoundPlayer";
import { editorReadouts, READ_ONLY } from "./editorStatusWords";
import { BACK_TITLE, LISTING_FIND_TITLE, lineTitle, START_LABEL_TITLE, sidebarHint } from "./editorWords";
import { listingLabels } from "./listingModel";
import { mmlTheme } from "./mmlLanguage";
import styles from "./SequenceEditor.module.css";
import { sequenceFileName } from "./sequenceFacts";
import { exportSequenceSource } from "./sequenceHost";

/**
 * A read-only view of a sequence that Pysar can't edit yet.
 *
 * The view shows the host's listing of the sequence's code and scrolls to
 * the sound's start label. A note above the code gives the reason from
 * document.readOnly. Playback and text or MIDI export work as for any
 * sequence sound.
 */
export function SequenceListing({
  archive,
  sound,
  player,
  document,
  onBack,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  document: SequenceSource;
  onBack(): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [error, setError] = useInlineError();
  const labels = useMemo(() => listingLabels(document.source), [document.source]);
  const entry = labels.find(label => label.name === document.entryLabel);

  function jump(line: number) {
    const editor = view.current;
    if (!editor) {
      return;
    }

    const target = editor.state.doc.line(Math.max(1, Math.min(line, editor.state.doc.lines)));
    editor.dispatch({
      selection: { anchor: target.from },
      effects: EditorView.scrollIntoView(target.from, {
        y: "start",
        yMargin: 40,
      }),
    });
    editor.focus();
  }

  useEffect(() => {
    const state = EditorState.create({
      doc: document.source,
      extensions: [
        lineNumbers(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        drawSelection(),
        highlightSelectionMatches(),
        keymap.of([...defaultKeymap, ...searchKeymap]),
        mmlTheme,
        EditorState.readOnly.of(true),
        EditorView.contentAttributes.of({
          "aria-label": "Sequence listing",
          "aria-readonly": "true",
          spellcheck: "false",
        }),
        EditorView.updateListener.of(update => {
          if (!update.selectionSet) {
            return;
          }

          const pos = update.state.selection.main.head;
          const line = update.state.doc.lineAt(pos);
          setCursor({ line: line.number, column: pos - line.from + 1 });
        }),
      ],
    });

    // Shadow root keeps CodeMirror's styles separate, same as the editor.
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: "open" });
    const editor = new EditorView({ state, parent: root, root });
    view.current = editor;
    if (entry) {
      const target = editor.state.doc.line(entry.line);
      editor.dispatch({
        selection: { anchor: target.from },
        effects: EditorView.scrollIntoView(target.from, {
          y: "start",
          yMargin: 40,
        }),
      });
    }
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [document.source]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportListing = () => {
    void exportSequenceSource(archive.id, sound.sound_id, document.source, document.entryLabel).catch(reason =>
      setError(reason),
    );
  };
  const details = document.details;
  const fileName = sequenceFileName(details);

  // Memoized so cursor moves don't rebuild the list. jump() only reads refs.
  const labelList = useMemo(
    () => (
      <ul>
        {labels.map(label => (
          <li key={label.line}>
            <button
              type="button"
              data-start={label.name === document.entryLabel || undefined}
              onClick={() => jump(label.line)}
              title={lineTitle(label.line)}
            >
              {label.name}
            </button>
          </li>
        ))}
      </ul>
    ),
    [labels, document.entryLabel],
  ); // eslint-disable-line react-hooks/exhaustive-deps

  useViewStatus(archive.id, {
    selection: { id: sound.sound_id, name: sound.name },
    counts: [],
    hints: [],
    note: READ_ONLY,
    readouts: editorReadouts({ line: cursor.line, column: cursor.column, dialect: document.dialect }),
  });
  return (
    <>
      <SidebarTakeover side="left" title={sound.name} label="Sequence" hint={sidebarHint(sound.name, fileName)}>
        <nav className={styles.listingLabels} aria-label="Labels of the listing">
          <h3>
            Labels <small>{count(labels.length)}</small>
          </h3>
          {labelList}
        </nav>
      </SidebarTakeover>
      {/* The listing's crumbs and tools sit in the app toolbar, like the editor's */}
      <ToolbarTakeover at="start">
        <div className={`${styles.bar} ${styles.crumbs}`}>
          <button className={styles.back} onClick={onBack} title={BACK_TITLE}>
            <ChevronLeftIcon />
            <span className={styles.backWord}>Sounds</span>
          </button>
          <span className={styles.soundName} title={sound.name}>
            {sound.name}
          </span>
          <span className={styles.slash}>/</span>
          <span className={styles.listingStart} title={START_LABEL_TITLE}>
            {document.entryLabel}
          </span>
        </div>
      </ToolbarTakeover>
      <ToolbarTakeover at="end">
        <div className={`${styles.bar} ${styles.headerEnd}`}>
          <div className={styles.tools} role="toolbar" aria-label="Listing">
            <button
              className={styles.icon}
              aria-label="Play"
              title="Play"
              onClick={() => {
                void player.play(archive.id, sound, 0, false, undefined, {});
              }}
            >
              <PlaybackIcon />
            </button>
            <button
              className={styles.icon}
              aria-label="Find"
              title={LISTING_FIND_TITLE()}
              onClick={() => {
                if (view.current) {
                  openSearchPanel(view.current);
                }
              }}
            >
              <FindIcon />
            </button>
            <button className={styles.icon} aria-label="Export…" title="Export" onClick={exportListing}>
              <ExportIcon />
            </button>
          </div>
        </div>
      </ToolbarTakeover>
      {/* Neutral status, not an error: Pysar just can't edit this format yet */}
      <p className={styles.readOnly} role="status">
        {document.readOnly ?? details.readOnly}
      </p>
      <div className={styles.body}>
        <div className={styles.codePanel}>
          <div className={styles.editorColumn}>
            <div className={styles.code} ref={host} data-listing-host />
          </div>
        </div>
      </div>
      {error && (
        <div className={styles.message} data-error="true" role="alert">
          <div className={styles.messageText}>
            <span>{error.message}</span>
            <ErrorDetails details={error.details} />
          </div>
          <button className={styles.dismiss} aria-label="Dismiss" onClick={() => setError("")}>
            ×
          </button>
        </div>
      )}
    </>
  );
}
