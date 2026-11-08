import type { RefObject } from 'react';
import type { EditorView } from '@codemirror/view';
import { undo, redo } from '@codemirror/commands';
import { isMac } from '../common';
import { ExportIcon, FindIcon, KeyboardIcon, MoreIcon, NotesIcon, RedoIcon, UndoIcon } from '../icons';
import styles from './SequenceEditor.module.css';

/** Shortcut label for a note edit in the platform's notation. */
const noteKeys = (semitones: number) => `${Math.abs(semitones) === 12 ? (isMac() ? '⇧' : 'Shift+') : ''}${isMac() ? '⌥⌘' : 'Ctrl+Alt+'}${semitones > 0 ? '↑' : '↓'}`;

/** Toggle between the shown sequence's code and the entire file.

    Sits in the header while wide and in the "more" menu while narrow. */
export function ScopeButtons({ entireFile, checking, setScope }: { entireFile: boolean; checking: boolean; activeName: string; setScope(entire: boolean): void }) {
  return <>
    <button type="button" aria-pressed={!entireFile} disabled={entireFile && checking} onClick={() => setScope(false)}>This sequence</button>
    <button type="button" aria-pressed={entireFile} onClick={() => setScope(true)}>Entire file</button>
  </>;
}

/** What the Notes menu would edit. */
export interface NoteTarget { count: number; picked: boolean; cursor: boolean }

export interface EditorToolsProps {
  view: RefObject<EditorView | null>;
  busy: boolean;
  platform: string;
  notesMenu: boolean; setNotesMenu: React.Dispatch<React.SetStateAction<boolean>>; notesRef: RefObject<HTMLDivElement | null>;
  noteTarget: NoteTarget | null;
  noteEdit: RefObject<(edit: 'transpose' | 'velocity', amount: number) => void>;
  moreMenu: boolean; setMoreMenu: React.Dispatch<React.SetStateAction<boolean>>; moreRef: RefObject<HTMLDivElement | null>;
  keyboardOpen: boolean; toggleKeyboard(): void;
  find(): void;
  exportSource(): void;
  /** Scope buttons for the "more" menu. */
  scope: React.ReactNode;
}

/** The editor's toolbar in the score's bar. It stays put in every layout.

    When narrow, export and the scope buttons move into "more". */
export function EditorTools({ view, busy, platform, notesMenu, setNotesMenu, notesRef, noteTarget, noteEdit, moreMenu, setMoreMenu, moreRef, keyboardOpen, toggleKeyboard,
  find, exportSource, scope }: EditorToolsProps) {
  return <div className={styles.tools} role="toolbar" aria-label="Code">
    <button className={styles.icon} aria-label="Undo MML edit" title="Undo (⌘Z / Ctrl+Z)" disabled={busy} onClick={() => { if (view.current) undo(view.current); }}><UndoIcon /></button>
    <button className={styles.icon} aria-label="Redo MML edit" title="Redo (⇧⌘Z / Ctrl+Y)" disabled={busy} onClick={() => { if (view.current) redo(view.current); }}><RedoIcon /></button>
    <span className={styles.divider} />
    <button className={`${styles.icon} ${styles.roomyOnly}`} aria-label="Find" title="Find and replace (⌘F)" onClick={find}><FindIcon /></button>
    {/* Transpose or scale velocity of the selected lines or the notes picked in the score */}
    <div className={styles.menuWrap} ref={notesRef}>
      <button className={styles.toggle} aria-expanded={notesMenu} aria-haspopup="dialog" aria-label="Notes" data-open={notesMenu || undefined} onClick={() => setNotesMenu(open => !open)}
        title={`Move the notes of the lines selected, or of the notes picked in the score, up or down (${noteKeys(1)} ${noteKeys(-1)}, an octave with ${isMac() ? '⇧' : 'Shift'}), or make them louder or quieter`}>
        <NotesIcon /><span className={styles.word}>Notes</span></button>
      {notesMenu && noteTarget && <div className={styles.menu} role="dialog" aria-label="Note edits" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setNotesMenu(false); } }}>
        <p>{noteTarget.count ? `${noteTarget.count} note line${noteTarget.count === 1 ? '' : 's'}: ${noteTarget.picked ? 'selected in score' : noteTarget.cursor ? 'at cursor' : 'selected'}`
          : 'Select notes in the code or score.'}</p>
        <div className={styles.menuRow}><span>Transpose</span>
          {([[-12, '−12'], [-1, '−1'], [1, '+1'], [12, '+12']] as const).map(([by, text]) =>
            <button key={by} disabled={busy || !noteTarget.count} title={`${Math.abs(by) === 12 ? 'An octave' : 'A semitone'} ${by > 0 ? 'up' : 'down'} (${noteKeys(by)})`}
              onClick={() => noteEdit.current('transpose', by)}>{text}</button>)}</div>
        <div className={styles.menuRow}><span>Velocity</span>
          {([[0.8, '−20%'], [0.9, '−10%'], [1.1, '+10%'], [1.25, '+25%']] as const).map(([by, text]) =>
            <button key={by} disabled={busy || !noteTarget.count} title={`Velocities × ${by}, within 1 to 127`} onClick={() => noteEdit.current('velocity', by)}>{text}</button>)}</div>
        
      </div>}
    </div>
    <button className={`${styles.toggle} ${styles.roomyOnly}`} aria-pressed={keyboardOpen} aria-label="Keyboard" title="The keyboard: play the instruments of the sequence"
      onClick={toggleKeyboard}><KeyboardIcon /><span className={styles.word}>Keyboard</span></button>
    <button className={`${styles.icon} ${styles.wideOnly}`} aria-label="Export…" title={'Export'}
      onClick={exportSource}><ExportIcon /></button>
    {/* Narrow: scope and export. Narrower still: find and keyboard too */}
    <div className={`${styles.menuWrap} ${styles.narrowOnly}`} ref={moreRef}>
      <button className={styles.icon} aria-label="More" aria-haspopup="dialog" aria-expanded={moreMenu} data-open={moreMenu || undefined}
        title="More actions" onClick={() => setMoreMenu(open => !open)}>
        <MoreIcon className={styles.dots} /></button>
      {moreMenu && <div className={styles.menu} role="dialog" aria-label="More" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setMoreMenu(false); } }}>
        <p>Code scope</p>
        <div className={styles.menuScope} role="group" aria-label="Code scope">{scope}</div>
        <div className={styles.menuItems}>
          <button type="button" className={`${styles.menuItem} ${styles.tightOnly}`} title="Find and replace (⌘F)" onClick={() => { setMoreMenu(false); find(); }}>
            <FindIcon />Find and replace…<kbd>{isMac() ? '⌘F' : 'Ctrl+F'}</kbd></button>
          <button type="button" className={`${styles.menuItem} ${styles.tightOnly}`} aria-pressed={keyboardOpen} title="The keyboard: play the instruments of the sequence"
            onClick={() => { setMoreMenu(false); toggleKeyboard(); }}><KeyboardIcon />Keyboard</button>
          <button type="button" className={styles.menuItem} title={`The MML as it is, comments and all, or what it plays (from the label it starts at) as MIDI or a ${platform} sequence file`}
            onClick={() => { setMoreMenu(false); exportSource(); }}><ExportIcon />Export…</button>
        </div>
      </div>}
    </div>
  </div>;
}
