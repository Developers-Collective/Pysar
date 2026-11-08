import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import type { ArchiveDocument, SoundRow } from '../../shared/archives';
import type { SequenceSource } from '../../shared/sequences';
import { errorMessage } from '../common';
import { ChevronLeftIcon, ExportIcon, FindIcon, PlaybackIcon } from '../icons';
import type { SoundPlayer } from '../sounds/SoundPlayer';
import { SidebarTakeover } from '../shell/Sidebar';
import { mmlTheme } from './mmlLanguage';
import { sequenceFileName } from './sequenceFacts';
import { listingLabels } from './listingModel';
import styles from './SequenceEditor.module.css';

/** Read-only view of a sequence Pysar can't edit yet (document.readOnly is the reason shown).

    Shows the host's listing of the code from the sound's start. Playback and text or MIDI export
    work as for any sequence sound. */
export function SequenceListing({ archive, sound, player, document, onBack }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; document: SequenceSource; onBack(): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [error, setError] = useState('');
  const labels = useMemo(() => listingLabels(document.source), [document.source]);
  const entry = labels.find(label => label.name === document.entryLabel);

  function jump(line: number) {
    const editor = view.current;
    if (!editor) return;
    const target = editor.state.doc.line(Math.max(1, Math.min(line, editor.state.doc.lines)));
    editor.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 40 }) });
    editor.focus();
  }

  useEffect(() => {
    const state = EditorState.create({
      doc: document.source,
      extensions: [lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), highlightSelectionMatches(),
        keymap.of([...defaultKeymap, ...searchKeymap]), mmlTheme,
        EditorState.readOnly.of(true),
        EditorView.contentAttributes.of({ 'aria-label': 'Sequence listing', 'aria-readonly': 'true', spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if (!update.selectionSet) return;
          const pos = update.state.selection.main.head, line = update.state.doc.lineAt(pos);
          setCursor({ line: line.number, column: pos - line.from + 1 });
        })],
    });
    // Shadow root keeps CodeMirror's styles separate, same as the editor.
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: 'open' });
    const editor = new EditorView({ state, parent: root, root });
    view.current = editor;
    if (entry) {
      const target = editor.state.doc.line(entry.line);
      editor.dispatch({ selection: { anchor: target.from }, effects: EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 40 }) });
    }
    return () => { editor.destroy(); view.current = null; };
  }, [document.source]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportListing = () => {
    void window.desktop.exportSequenceSource(archive.id, sound.sound_id, document.source, document.entryLabel)
      .catch(reason => setError(errorMessage(reason)));
  };
  const details = document.details;
  const fileName = sequenceFileName(details);
  // Memoized so cursor moves don't rebuild the list. jump() only reads refs.
  const labelList = useMemo(() => <ul>{labels.map(label => <li key={label.line}>
    <button type="button" data-start={label.name === document.entryLabel || undefined} onClick={() => jump(label.line)}
      title={`Line ${label.line}`}>{label.name}</button></li>)}</ul>, [labels, document.entryLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  return <>
    <SidebarTakeover side="left" title={sound.name} label="Sequence" hint={`${sound.name}\nPlays ${fileName}`}>
      <nav className={styles.listingLabels} aria-label="Labels of the listing">
        <h3>Labels <small>{labels.length.toLocaleString('en-US')}</small></h3>
        {labelList}
      </nav>
    </SidebarTakeover>
    <header className={styles.header}>
      <div className={styles.crumbs}>
        <button className={styles.back} onClick={onBack}>
          <ChevronLeftIcon />Sounds</button>
        <span className={styles.soundName} title={sound.name}>{sound.name}</span>
        <span className={styles.slash}>/</span>
        <span className={styles.listingStart} title="The label the sound starts at">{document.entryLabel}</span>
      </div>
      <div className={styles.headerEnd}>
        <div className={styles.tools} role="toolbar" aria-label="Listing">
          <button className={styles.icon} aria-label="Play" title="Play"
            onClick={() => { void player.play(archive.id, sound, 0, false, undefined, {}); }}><PlaybackIcon /></button>
          <button className={styles.icon} aria-label="Find" title="Find (⌘F)" onClick={() => { if (view.current) openSearchPanel(view.current); }}><FindIcon /></button>
          <button className={styles.icon} aria-label="Export…" title="Export" onClick={exportListing}><ExportIcon /></button>
        </div>
      </div>
    </header>
    {/* Neutral status, not an error: Pysar just can't edit this format yet */}
    <p className={styles.readOnly} role="status">{document.readOnly ?? details.readOnly}</p>
    <div className={styles.body}>
      <div className={styles.codePanel}>
        <div className={styles.editorColumn}><div className={styles.code} ref={host} data-listing-host /></div>
      </div>
    </div>
    {error && <div className={styles.message} data-error="true" role="alert"><span>{error}</span>
      <button className={styles.dismiss} aria-label="Dismiss" onClick={() => setError('')}>×</button></div>}
    <footer className={styles.status}><span>Read-only</span>
      <span className={styles.cursor}>Ln {cursor.line.toLocaleString('en-US')}, Col {cursor.column} <span>{document.dialect}</span></span>
    </footer>
  </>;
}
