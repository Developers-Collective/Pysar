import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorView, type ViewUpdate } from '@codemirror/view';
import { openSearchPanel } from '@codemirror/search';
import { setDiagnostics } from '@codemirror/lint';
import type { ArchiveDocument, SoundRow } from '../../shared/archives';
import type { SequenceFlowLabel, SequenceValidation } from '../../shared/sequences';
import { errorMessage } from '../common';
import type { SoundPlayer } from '../sounds/SoundPlayer';
import { LABEL_LINE, allowSequenceEdit, inSequenceView, sequenceFlowState, showEntireSequenceFile, updateSequenceFlow, updateSequenceSoundReferences } from './sequenceView';
import { SidebarTakeover, useSidebarAccess } from '../shell/Sidebar';
import { NavigatorPlaceholder, SequenceNavigator, StartsAt, type NavCallers, type NavLabel, type NavSound, type NavTrack } from './SequenceNavigator';
import { SequenceKeyboard } from './SequenceKeyboard';
import { sequenceFileName } from './sequenceFacts';
import { formatBytes } from '../sounds/useSoundDetails';
import { takeRevealStart } from './editorReveal';
import { ScoreView, defaultScorePrefs } from './score/ScoreView';
import { useSequenceScore, type ScoreRequest } from './score/useSequenceScore';
import { useAudition } from './score/useAudition';
import { useSoundingLines } from './score/useSoundingLines';
import { useNoteEditing } from './score/editing/useNoteEditing';
import { barOf, changedLines, gutterTracks } from './score/scoreModel';
import { flashLines, setChangedLines, setInlineDiagnostics, setLineTracks, setSelectedLines, setSoundingLines } from './score/codeSync';
import { scaleVelocity, selectedNoteCount, transpose } from './noteEdits';
import { labelAtLine } from './navigatorModel';
import { commandHint } from './commandHint';
import { LabelPalette } from './LabelPalette';
import { SequenceListing } from './SequenceListing';
import { draftChanged, makeRoom, openDraftsOf, shownAs, type SequenceDraft, type SequenceDrafts } from './sequenceDrafts';
import { useOutsidePress } from './useOutsidePress';
import { useEditorSplit } from './useEditorSplit';
import { useScoreLineMapping } from './useScoreLineMapping';
import { useDraftValidation } from './useDraftValidation';
import { QUIET_MS, useEditorView } from './useEditorView';
import { EditorTools, ScopeButtons } from './EditorTools';
import { EditorHeader } from './EditorHeader';
import styles from './SequenceEditor.module.css';

// The sequence editor: score above MML code, with the label navigator in the left sidebar.
// SequenceEditor loads or reloads the draft. DocumentEditor holds the open editor's state and wiring.

export type { EditorLayout, SequenceDraft, SequenceDrafts } from './sequenceDrafts';

export function SequenceEditor({ archive, sound, player, drafts, onBack, onOpen }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; drafts: SequenceDrafts; onBack(): void; onOpen(sound: SoundRow): void;
}) {
  const key = `${archive.id}/${sound.sound_id}`;
  const [draft, setDraft] = useState<SequenceDraft | null>(() => drafts.get(key) ?? null);
  const [error, setError] = useState('');
  // The draft being replaced by the archive's version. The new draft inherits its view settings
  // and scroll position. Restoring the scroll also leaves focus alone, as after an archive undo.
  const shown = useRef<{ key: string; draft: SequenceDraft } | null>(null);
  const reload = useCallback(() => {
    const old = drafts.get(key);
    if (old) {
      shown.current = { key, draft: old };
      // Ignore failures. The archive's tab may be closing.
      if (draftChanged(old)) void window.desktop.setSequenceDraft(archive.id, sound.sound_id, false).catch(() => {});
    }
    drafts.delete(key); setError(''); setDraft(null);
  }, [archive.id, sound.sound_id, key, drafts]);
  useEffect(() => {
    if (draft) return;
    let active = true;
    void window.desktop.getSequenceSource(archive.id, sound.sound_id).then(document => {
      if (!active) return;
      if (!document) throw new Error('Archive unavailable. Reopen it.');
      if ('error' in document) throw new Error(document.error);
      makeRoom(drafts);
      // The old editor stored its scroll in the draft when it unmounted.
      const was = shown.current?.key === key ? shown.current.draft : null;
      shown.current = null;
      const kept: Partial<SequenceDraft> = was ? shownAs(was) : {};
      const value = { ...kept, document, text: document.source, baseline: document.source, entryLabel: document.entryLabel, baselineEntry: document.entryLabel };
      drafts.set(key, value); setDraft(value);
    }).catch(reason => { if (active) setError(errorMessage(reason)); });
    return () => { active = false; };
  }, [archive.id, sound.sound_id, key, draft, drafts]);
  return <section className={styles.workspace} aria-label="Sequence editor">
    {/* Hold the left sidebar while the sequence (re)opens. The navigator fills it once loaded */}
    <SidebarTakeover side="left" title={sound.name} label="Sequence">
      <NavigatorPlaceholder error={error} /></SidebarTakeover>
    {/* Sequences Pysar can't edit yet show as a read-only listing */}
    {draft && draft.document.details.readOnly ? <SequenceListing key={key} archive={archive} sound={sound} player={player} document={draft.document} onBack={onBack} />
      : draft ? <DocumentEditor key={key} archive={archive} sound={sound} player={player} draft={draft} drafts={drafts} onBack={onBack} onOpen={onOpen} onReload={reload} />
      : <div className={styles.loading}>{error ? <><p role="alert">{error}</p><button onClick={onBack}>Back to sounds</button></>
        : <><span className={styles.loadingLanes} aria-hidden="true"><span /><span /><span /></span><p role="status">Loading…</p></>}</div>}
  </section>;
}

function DocumentEditor({ archive, sound, player, draft, drafts, onBack, onOpen, onReload }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; draft: SequenceDraft; drafts: SequenceDrafts; onBack(): void; onOpen(sound: SoundRow): void;
  onReload(): void;
}) {
  // The inspector opened us to change reserved tracks. Start at the start label.
  const [revealing] = useState(() => takeRevealStart(archive.id, sound.sound_id));
  const [focusSymbol, setFocusSymbol] = useState(() => {
    if (revealing) draft.focusSymbol = draft.entryLabel;
    const current = player.getSnapshot();
    if (current.documentId === archive.id && current.sound?.sound_id === sound.sound_id &&
        !current.selection.sequenceDraft && ['playing', 'paused', 'loading', 'ended'].includes(current.status)) draft.focusSymbol = draft.entryLabel;
    return draft.focusSymbol ?? draft.entryLabel;
  });
  const [referenceSymbol, setReferenceSymbol] = useState<string | null>(null);
  // The keyboard starts closed since the score already plays and shows notes.
  const [keyboardOpen, setKeyboardOpen] = useState(draft.keyboardOpen ?? false);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [showProblems, setShowProblems] = useState(false);
  const [confirmRevert, setConfirmRevert] = useState(false);
  const revertRef = useRef<HTMLDivElement>(null);
  useOutsidePress(confirmRevert, revertRef, setConfirmRevert);
  const [entireFile, setEntireFile] = useState(draft.entireFile ?? false);
  const [jumpHistory, setJumpHistory] = useState<number[]>([]);
  const [palette, setPalette] = useState(false);
  const [applied, setApplied] = useState(false);
  // Follow: one switch for both the score's paging and the code's scrolling (see onSounding).
  const following = useRef({ on: true, preferred: null as number | null, last: null as number | null, quietUntil: 0 });
  // Popovers that close on an outside press: Notes, "more" and the Revert confirmation.
  const [notesMenu, setNotesMenu] = useState(false);
  const notesRef = useRef<HTMLDivElement>(null);
  useOutsidePress(notesMenu, notesRef, setNotesMenu);
  const [moreMenu, setMoreMenu] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useOutsidePress(moreMenu, moreRef, setMoreMenu);
  // Tracks the start label's position through edits and the labels of the last check.
  // Lets "Starts at" follow a rename of the start label in the text.
  const entryAnchor = useRef<{ name: string; pos: number } | null>(null);
  const knownLabels = useRef<Set<string> | null>(null);
  // Bumped when "Starts at" follows a rename. It flashes.
  const [entryFollowed, setEntryFollowed] = useState(0);
  const mounted = useRef(true);
  const reported = useRef(draftChanged(draft));
  // Safe mode only protects what the game relies on, like the start and the mutable tracks.
  // The host refuses an apply that changes those.
  const [refused, setRefused] = useState(false);
  // The archive's version can change under the draft, e.g. by undoing an apply. A clean draft
  // follows it. A changed draft asks.
  const [stale, setStale] = useState(false);
  const applying = useRef(false);
  // Line to jump to once another sequence of the file has loaded.
  const pendingJump = useRef<number | null>(null);
  useEffect(() => {
    let active = true;
    void window.desktop.getSequenceDetails(archive.id, sound.sound_id).then(details => {
      if (!active || !details || applying.current) return;
      const changed = details.fingerprint !== draft.document.details.fingerprint;
      if (changed && !draftChanged(draft)) onReload();
      else setStale(changed);
    }).catch(() => {});
    return () => { active = false; };
  }, [archive.id, archive.editRevision, sound.sound_id, draft, onReload]);
  async function keepDraft() {
    try {
      const document = await window.desktop.getSequenceSource(archive.id, sound.sound_id);
      if (!document || 'error' in document) throw new Error(document ? document.error : 'Archive unavailable. Reopen it.');
      draft.document = document; draft.baseline = document.source; draft.baselineEntry = document.entryLabel;
      reportDirty();
      if (mounted.current) { setStale(false); setRevision(n => n + 1); }
    } catch (reason) { if (mounted.current) setError(errorMessage(reason)); }
  }
  const dirty = draftChanged(draft);
  const reportDirty = () => {
    const changed = draftChanged(draft);
    if (reported.current !== changed) {
      reported.current = changed;
      void window.desktop.setSequenceDraft(archive.id, sound.sound_id, changed).catch(reason => setError(errorMessage(reason)));
    }
  };
  function chooseFocus(symbol: string) {
    if (symbol === (draft.focusSymbol ?? draft.entryLabel)) return;
    draft.focusSymbol = symbol; setFocusSymbol(symbol); setChecking(true); setNotice('');
  }
  function goToLabel(editor: EditorView, pos: number) {
    const range = editor.state.wordAt(pos);
    if (!range) return false;
    const word = editor.state.sliceDoc(range.from, range.to);
    const labels = editor.state.field(sequenceFlowState).labels;
    // Prefer a local label under the enclosing public label, else the only label of that name.
    const scope = labels.filter(label => label.public && label.pos <= pos).at(-1)?.name;
    const named = labels.filter(label => label.name === word);
    const target = named.find(label => label.public || label.symbol === `${scope}::${word}`) ?? (named.length === 1 ? named[0] : undefined);
    if (!target || target.pos === editor.state.doc.lineAt(pos).from) return false;
    setJumpHistory(history => [...history.slice(-31), pos]);
    jump(editor.state.doc.lineAt(target.pos).number);
    return true;
  }
  /** Moves the cursor to a line and scrolls to it, switching to the entire file if needed.

      Pass focus=false from the score so focus stays there. */
  function jump(line: number, focus = true) {
    const editor = view.current;
    if (!editor) return;
    const target = editor.state.doc.line(Math.max(1, Math.min(line, editor.state.doc.lines)));
    const outside = !inSequenceView(editor.state, target.from);
    if (outside) { setEntireFile(true); draft.entireFile = true; }
    editor.dispatch({ selection: { anchor: target.from + (focus ? 0 : /^\s*/.exec(target.text)![0].length) }, userEvent: focus ? 'select' : 'select.score',
      effects: [EditorView.scrollIntoView(target.from, { y: focus ? 'center' : 'nearest', yMargin: 60 }), ...(outside ? [showEntireSequenceFile.of(true)] : [])] });
    if (focus) editor.focus();
  }

  const { validation, checking, setChecking } = useDraftValidation(archive.id, sound.sound_id, draft, revision, focusSymbol, view, onChecked, setError);
  const [scoreRequest, setScoreRequest] = useState<ScoreRequest | null>(() => draft.document.details.fingerprint
    ? { source: draft.text, fingerprint: draft.document.details.fingerprint, entryLabel: draft.entryLabel, focusLabel: focusSymbol } : null);
  const [prefs] = useState(() => draft.scorePrefs ??= defaultScorePrefs());
  const [followCode, setFollowCode] = useState(() => draft.followCode ?? prefs.follow ?? true);
  following.current.on = followCode;
  const setFollow = (on: boolean) => { draft.followCode = on; prefs.follow = on; setFollowCode(on); };
  const publicLabels = () => new Set((validation?.labels ?? []).filter(label => label.public).map(label => label.name).concat(draft.document.details.labels));
  const errorsText = (validation?.diagnostics ?? []).filter(problem => problem.severity === 'error');
  const score = useSequenceScore(archive.id, sound.sound_id, scoreRequest, archive.editRevision, publicLabels,
    errorsText.length ? `${errorsText.length} error${errorsText.length === 1 ? '' : 's'} in the MML` : '');
  const model = score.model;
  const scoreLines = useScoreLineMapping(draft, score, view);
  const { scoreText, mapping, toCurrent, toScore } = scoreLines;
  const [selectedNotes, setSelectedNotes] = useState<ReadonlySet<number>>(new Set());
  const [reveal, setReveal] = useState(0);
  const [changed, setChanged] = useState<{ changed: Set<number>; removed: Set<number> }>({ changed: new Set(), removed: new Set() });
  const [pulse, setPulse] = useState<{ notes: ReadonlySet<number>; at: number } | null>(null);
  // A new score has new note indices. Drop the selection unless the notes are the same.
  const lastModel = useRef(model);
  useEffect(() => {
    if (lastModel.current && model && lastModel.current.score.notes.length !== model.score.notes.length) setSelectedNotes(new Set());
    lastModel.current = model;
  }, [model]);

  // Keymap handlers, reassigned below on every render.
  const play = useRef<(line: number) => Promise<void>>(async () => {});
  const noteEdit = useRef<(edit: 'transpose' | 'velocity', amount: number) => void>(() => {});
  useEditorView({ draft, revealing, busy, host, view, mounted, following, play, noteEdit, goToLabel, chooseFocus, jump, setError, setReferenceSymbol, setJumpHistory,
    setPalette, setCursor, onUpdate: onCodeUpdate });
  function onCodeUpdate(update: ViewUpdate) {
    if (update.docChanged) {
      draft.text = update.state.doc.toString();
      if (entryAnchor.current) entryAnchor.current.pos = update.changes.mapPos(entryAnchor.current.pos, 1);
      scoreLines.follow(update.changes);
      setRevision(n => n + 1); setChecking(true); setError(''); setNotice(''); setRefused(false); reportDirty();
      setJumpHistory(history => history.map(pos => update.changes.mapPos(pos, 1)));
  }
  if (update.selectionSet || update.docChanged) {
    const pos = update.state.selection.main.head, line = update.state.doc.lineAt(pos);
    setCursor({ line: line.number, column: pos - line.from + 1 });
    // A user cursor move scrolls the score to that line's notes.
    if (update.selectionSet && !update.transactions.some(tr => tr.isUserEvent('select.score'))) setReveal(n => n + 1);
  }
  }
  function onChecked(editor: EditorView, result: SequenceValidation, text: string) {
    // Follow a rename of the start label. If the shown label changed with it, a new check is
    // coming and this flow is skipped.
    const refocused = followEntry(editor, result);
    if (result.valid && result.flow && !refocused) editor.dispatch({ effects: updateSequenceFlow.of(result.flow) });
    editor.dispatch(setDiagnostics(editor.state, result.diagnostics.map(diagnostic => {
      const line = editor.state.doc.line(Math.max(1, Math.min(diagnostic.line, editor.state.doc.lines)));
      const from = Math.min(line.to, line.from + (diagnostic.column ?? 1) - 1);
      const to = diagnostic.endColumn ? Math.min(line.to, line.from + diagnostic.endColumn - 1) : line.to;
      return { from, to: Math.max(from, to), severity: diagnostic.severity, message: diagnostic.message };
    })));
    editor.dispatch({ effects: setInlineDiagnostics.of(result.diagnostics.map(each => ({ line: each.line, message: each.message, severity: each.severity }))) });
    // Valid text: request its score. After a refocus the next check requests it instead.
    const fingerprint = draft.document.details.fingerprint;
    if (!result.valid) setScoreRequest(null);
    else if (fingerprint && !refocused) {
      scoreLines.track(text);
      setScoreRequest(old => old && old.source === text && old.focusLabel === focusSymbol && old.entryLabel === draft.entryLabel && old.fingerprint === fingerprint
        ? old : { source: text, fingerprint, entryLabel: draft.entryLabel, focusLabel: focusSymbol });
  }
  if (pendingJump.current !== null && result.valid) { const line = pendingJump.current; pendingJump.current = null; jump(line); }
  }
  /** Updates the start label from a check, following a rename at its old position.

      Returns whether the shown label changed with it. */
  function followEntry(editor: EditorView, result: SequenceValidation): boolean {
    const names = new Set(result.labels.filter(label => label.public).map(label => label.name));
    const known = knownLabels.current;
    knownLabels.current = names;
    const found = result.labels.find(label => label.public && label.name === draft.entryLabel);
    if (found) {
      if (found.line >= 1 && found.line <= editor.state.doc.lines) entryAnchor.current = { name: found.name, pos: editor.state.doc.line(found.line).from };
      return false;
    }
    const anchor = entryAnchor.current;
    if (!anchor || anchor.name !== draft.entryLabel || anchor.pos > editor.state.doc.length) return false;
    const renamed = LABEL_LINE.exec(editor.state.doc.lineAt(anchor.pos).text)?.[1];
    // Only a brand-new name counts as a rename. An existing one is a different label.
    if (!renamed || !names.has(renamed) || known?.has(renamed)) return false;
    const old = draft.entryLabel;
    entryAnchor.current = { name: renamed, pos: anchor.pos };
    draft.entryLabel = renamed;
    reportDirty();
    setEntryFollowed(n => n + 1);
    if ((draft.focusSymbol ?? old) !== old) return false;
    draft.focusSymbol = renamed; setFocusSymbol(renamed); setChecking(true);
    return true;
  }
  // Mark lines and notes changed since the last apply.
  useEffect(() => {
    const timer = setTimeout(() => {
      const next = changedLines(draft.baseline, draft.text);
      setChanged(next);
      view.current?.dispatch({ effects: setChangedLines.of(next) });
    }, 120);
    return () => clearTimeout(timer);
  }, [draft, revision]);
  // Gutter colors: the tracks that run each line, mapped to the current text.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const lines = new Map<number, number[]>();
    if (model && scoreText.current) for (const [line, tracks] of gutterTracks(model, scoreText.current.source)) lines.set(toCurrent(line), tracks);
    editor.dispatch({ effects: setLineTracks.of(lines) });
  }, [model, mapping]);
  // Highlight the lines of the notes picked in the score.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const lines = new Map<number, number>();
    if (model) for (const index of selectedNotes) {
      const note = model.score.notes[index];
      if (note) { const line = toCurrent(note.line); if (!lines.has(line)) lines.set(line, note.track); }
    }
    editor.dispatch({ effects: setSelectedLines.of(lines) });
  }, [selectedNotes, model, mapping]);
  const changedNotes = useMemo(() => {
    const notes = new Set<number>();
    if (model && changed.changed.size) model.score.notes.forEach((note, index) => { if (changed.changed.has(toCurrent(note.line))) notes.add(index); });
    return notes;
  }, [model, changed, mapping]);
  const scoreLine = model ? toScore(cursor.line) : 0;
  const cursorNotes = useMemo(() => new Set(model?.lineNotes.get(scoreLine) ?? []), [model, scoreLine]);
  /** Highlights sounding lines and, with Follow, scrolls to one sounding track's line.

      Track preference: open or picked in the score, then the cursor's, then the last followed,
      then the lowest. Paused for QUIET_MS after the user types, clicks or scrolls in the code. */
  const onSounding = useCallback((lines: Map<number, number[]>) => {
    const editor = view.current;
    if (!editor) return;
    const current = new Map<number, number>(), byTrack = new Map<number, number[]>();
    for (const [line, tracks] of lines) {
      const now = toCurrent(line);
      if (now < 1 || now > editor.state.doc.lines) continue;
      if (!current.has(now)) current.set(now, tracks[0]!);
      for (const track of tracks) { const list = byTrack.get(track); if (list) list.push(now); else byTrack.set(track, [now]); }
    }
    editor.dispatch({ effects: setSoundingLines.of(current) });
    const follow = following.current;
    if (!follow.on || !byTrack.size || performance.now() < follow.quietUntil) return;
    const track = [follow.preferred, follow.last].find(each => each !== null && byTrack.has(each)) ?? Math.min(...byTrack.keys());
    follow.last = track;
    const target = editor.state.doc.line(Math.min(...byTrack.get(track)!));
    if (!inSequenceView(editor.state, target.from)) return;
    const box = editor.scrollDOM.getBoundingClientRect(), at = editor.coordsAtPos(target.from);
    if (!at || at.top < box.top + 28 || at.bottom > box.bottom - 28) editor.dispatch({ effects: EditorView.scrollIntoView(target.from, { y: 'center' }) });
  }, [toCurrent]);
  useSoundingLines(player, archive.id, sound.sound_id, model, onSounding);
  following.current.preferred = prefs.expanded?.[0]
    ?? (model && selectedNotes.size ? model.score.notes[[...selectedNotes][0]!]?.track ?? null : null)
    ?? (model && cursorNotes.size ? model.score.notes[[...cursorNotes][0]!]?.track ?? null : model?.lineTracks.get(scoreLine)?.[0] ?? null);
  function selectNotes(notes: number[], mode: 'replace' | 'toggle' | 'add') {
    setSelectedNotes(old => {
      if (mode === 'replace') return new Set(notes);
      const next = new Set(old);
      for (const note of notes) { if (mode === 'toggle' && next.has(note)) next.delete(note); else next.add(note); }
      return next;
    });
  }
  const audition = useAudition(archive.id, sound.sound_id, focusSymbol, archive.editRevision, message => setError(message));
  // Score note edits become code transactions (score/editing).
  const noteEditing = useNoteEditing({ editor: () => view.current, model, status: score.status, scoreText: () => scoreText.current,
    dialect: draft.document.dialect, selected: selectedNotes, select: setSelectedNotes });

  play.current = line => {
    const notes = model?.lineNotes.get(toScore(line))?.map(index => model.score.notes[index]!.at) ?? [];
    return playFrom(notes.length ? Math.max(0, Math.min(...notes) - 0.05) : 0);
  };
  /** Lines for the Notes menu: a code selection, else the notes picked in the score, else the cursor line. */
  function noteLines(editor: EditorView): number[] | undefined {
    if (editor.state.selection.ranges.some(range => !range.empty) || !model || !selectedNotes.size) return undefined;
    return [...selectedNotes].flatMap(index => { const note = model.score.notes[index]; return note ? [toCurrent(note.line)] : []; });
  }
  noteEdit.current = (edit, amount) => {
    const editor = view.current;
    if (!editor || busy || editor.state.readOnly) return;
    const lines = noteLines(editor);
    const result = edit === 'transpose' ? transpose(editor, amount, lines) : scaleVelocity(editor, amount, lines);
    if (!result.changed) setNotice(result.skipped
      ? edit === 'transpose' ? 'Notes exceed the key range. Use a smaller transposition.' : 'Velocity uses expressions. Edit it in the code.'
      : 'No notes to change. Select notes in the code or score.');
  };
  async function playFrom(at: number, tracks?: number[]) {
    if (busy || checking || !validation?.valid || !validation.flow?.labels.some(label => label.symbol === focusSymbol)) return;
    selectInPlayer();
    await player.playSelectedSequence(at, tracks);
  }
  async function apply() {
    if (busy || checking || !validation?.valid) return;
    setBusy(true); setError(''); setNotice(''); setRefused(false); applying.current = true;
    const playing = player.getSnapshot();
    // Notes and lines to flash after the apply.
    const lit = { notes: changedNotes, lines: new Map([...changed.changed].map(line => [line, lineTrack(line)] as const)) };
    // The text can change during the apply. The sent text becomes the baseline.
    const sent = { source: draft.text, entryLabel: draft.entryLabel };
    try {
      const result = await window.desktop.applySequence(archive.id, sound.sound_id, { ...sent, fingerprint: draft.document.details.fingerprint! });
      if (!result || 'error' in result) {
        if (result && 'error' in result && result.protected && mounted.current) setRefused(true);
        throw new Error(result && 'error' in result ? result.error : 'Archive unavailable. Reopen it.');
      }
      // Keep the user's text and undo history. The binary file stores only commands.
      view.current?.dispatch({ effects: updateSequenceSoundReferences.of(result.soundReferences ?? []) });
      // Merge: the host's answer can leave fields out, like the vocabulary.
      draft.document = { ...draft.document, ...result }; draft.baseline = sent.source; draft.baselineEntry = sent.entryLabel;
      // Read the playback position before invalidateSound clears it.
      const now = player.getSnapshot();
      const here = now.documentId === archive.id && now.sound?.sound_id === sound.sound_id;
      const replay = here && (now.status === 'playing' || now.status === 'loading') ? { at: now.position, tracks: now.selection.tracks } : null;
      reportDirty(); player.invalidateSound(archive.id, sound.sound_id);
      // If it was playing, resume the applied version from the same spot. The player leaves this to the editor.
      if (result.changed && (here || (playing.documentId === archive.id && playing.sound?.sound_id === sound.sound_id))) {
        selectInPlayer();
        if (replay) void player.playSelectedSequence(replay.at, replay.tracks);
      }
      if (mounted.current) {
        setStale(false); setRevision(n => n + 1);
        setNotice(result.changed ? 'Changes applied. Save the archive.' : 'Source checked. Playback unchanged.');
        if (result.changed) {
          setApplied(true); setTimeout(() => { if (mounted.current) setApplied(false); }, 1800);
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setPulse({ notes: lit.notes, at: performance.now() });
          view.current?.dispatch({ effects: flashLines.of(lit.lines) });
          setTimeout(() => view.current?.dispatch({ effects: flashLines.of(new Map()) }), 1200);
        }
      }
    } catch (reason) { if (mounted.current) setError(errorMessage(reason)); }
    finally { applying.current = false; if (mounted.current) setBusy(false); }
  }
  /** The color track for a line: the first track that runs it. */
  function lineTrack(line: number): number {
    if (!model) return 0;
    const notes = model.lineNotes.get(toScore(line));
    return notes?.length ? model.score.notes[notes[0]!]!.track : model.lineTracks.get(toScore(line))?.[0] ?? 0;
  }
  function revert() {
    if (!view.current) return;
    view.current.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: draft.baseline }, annotations: allowSequenceEdit.of(true) });
    draft.entryLabel = draft.baselineEntry; draft.focusSymbol = draft.entryLabel; setFocusSymbol(draft.entryLabel); setChecking(true); reportDirty(); setRevision(n => n + 1); setConfirmRevert(false);
  }
  const problems = validation?.diagnostics ?? [];
  const errors = problems.filter(p => p.severity === 'error').length;
  const labels = (validation?.labels ?? draft.text.split('\n').flatMap((text, i) => {
    const match = LABEL_LINE.exec(text);
    return match ? [{ name: match[1]!, line: i + 1, public: !match[1]!.startsWith('_') }] : [];
  }));
  const flow = view.current?.state.field(sequenceFlowState);
  // Labels at their current positions, in text order.
  const allLabels = useMemo<NavLabel[]>(() => {
    const doc = view.current?.state.doc;
    const list = flow && doc ? flow.labels.map(label => ({ ...label, line: doc.lineAt(Math.min(label.pos, doc.length)).number })) : draft.document.flow?.labels ?? [];
    return [...list].sort((a, b) => a.line - b.line);
  }, [flow, draft.document.flow]);
  // Navigator data. The last label references are kept while a re-check is pending.
  const lastCallers = useRef<ReadonlyMap<string, NavCallers>>(new Map());
  const callers = useMemo<ReadonlyMap<string, NavCallers>>(() => {
    const doc = view.current?.state.doc;
    if (!flow?.valid || !doc) return lastCallers.current;
    const result = new Map<string, NavCallers>();
    for (const [symbol, refs] of flow.references) {
      const from = refs.commands.map(edge => { const line = doc.lineAt(Math.min(edge.from, doc.length)).number; return { line, label: labelAtLine(allLabels, line) }; });
      result.set(symbol, { count: refs.commands.length, from });
    }
    return lastCallers.current = result;
  }, [flow, allLabels]);
  const labelTracks = useMemo(() => {
    const result = new Map<string, number[]>();
    if (!model) return result;
    for (const label of allLabels) {
      const tracks = model.lineTracks.get(toScore(label.line));
      if (tracks?.length) result.set(label.symbol, [...tracks].sort((a, b) => a - b));
    }
    return result;
  }, [model, allLabels, toScore]);
  const navTracks = useMemo<NavTrack[]>(() => {
    const byTrack = new Map<number, NavTrack>();
    const add = (track: number, label: NavLabel | null, line: number | null) => {
      if (!byTrack.has(track)) byTrack.set(track, { track, instrument: model?.byTrack.get(track)?.instrument ?? null, label, line: label?.line ?? line });
    };
    add(0, allLabels.find(label => label.symbol === focusSymbol) ?? null, null);
    for (const label of allLabels) if (label.kind === 'track' && label.included && label.track !== undefined) add(label.track, label, null);
    for (const track of model?.tracks ?? []) {
      const note = model!.score.notes[track.notes[0] ?? -1];
      add(track.track, null, note ? toCurrent(note.line) : null);
    }
    return [...byTrack.values()].sort((a, b) => a.track - b.track);
  }, [allLabels, focusSymbol, model, toCurrent]);
  const otherSounds = useMemo<NavSound[]>(() => (draft.document.details.file?.sounds ?? []).filter(each => each.soundId !== sound.sound_id),
    [draft.document.details.file, sound.sound_id]);
  function setScope(entire: boolean) {
    setEntireFile(entire); draft.entireFile = entire;
    view.current?.dispatch({ effects: showEntireSequenceFile.of(entire) });
    if (!entire) {
      const entry = flow?.labels.find(label => label.symbol === focusSymbol);
      if (entry && view.current) jump(view.current.state.doc.lineAt(entry.pos).number);
    }
  }
  const entryExists = labels.some(label => label.public && label.name === draft.entryLabel);
  const canApply = !busy && !checking && Boolean(validation?.valid) && entryExists;
  const startLabels = labels.filter(label => label.public).map(label => label.name);
  function chooseEntry(name: string) {
    // The editor shows the new start label.
    chooseFocus(name);
    draft.entryLabel = name; reportDirty(); setRevision(n => n + 1); setNotice('');
    if (!entireFile) {
      const label = flow?.labels.find(item => item.symbol === name);
      if (label && view.current) jump(view.current.state.doc.lineAt(label.pos).number);
    }
  }
  const activeLabel = allLabels.find(label => label.symbol === focusSymbol);
  // The label's MML name. pysar_core names unnamed entry points _entry_<offset>.
  const activeName = activeLabel?.name ?? focusSymbol.split('::').at(-1)!;
  function selectLabel(label: SequenceFlowLabel) {
    if (entireFile) chooseFocus(label.symbol);
    jump(label.line);
  }
  /** Palette pick. A label in another sequence of the file switches to that sequence. */
  function pickLabel(label: SequenceFlowLabel) {
    setPalette(false);
    if (layout === 'score') setLayout('both');
    if (entireFile || label.included) { selectLabel(label); return; }
    pendingJump.current = label.line;
    chooseFocus(label.symbol);
  }
  /** Navigator: scrolls a line near the top and pauses Follow for a moment. */
  function showLine(line: number, focus: boolean) {
    const editor = view.current;
    if (!editor) return;
    const target = editor.state.doc.line(Math.max(1, Math.min(line, editor.state.doc.lines)));
    const outside = !inSequenceView(editor.state, target.from);
    if (outside) { setEntireFile(true); draft.entireFile = true; }
    following.current.quietUntil = performance.now() + QUIET_MS;
    editor.dispatch({ selection: { anchor: target.from }, userEvent: 'select.navigator',
      effects: [EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 56 }), ...(outside ? [showEntireSequenceFile.of(true)] : [])] });
    if (focus) editor.focus();
  }
  /** Navigator: puts the cursor on a line and flashes it in its track's color.

      With focus and only the score shown, the code is shown too. */
  const navigatorFlash = useRef(0);
  function navigateLine(line: number, focus: boolean, track = 0) {
    const editor = view.current;
    if (!editor) return;
    if (layout === 'score' && focus) setLayout('both');
    showLine(line, focus);
    const number = Math.max(1, Math.min(line, editor.state.doc.lines));
    window.clearTimeout(navigatorFlash.current);
    editor.dispatch({ effects: flashLines.of(new Map([[number, track]])) });
    navigatorFlash.current = window.setTimeout(() => view.current?.dispatch({ effects: flashLines.of(new Map()) }), 1200);
  }
  const navigateLabel = (label: NavLabel, focus: boolean) => navigateLine(label.line, focus, labelTracks.get(label.symbol)?.[0] ?? 0);
  /** Navigator: makes the editor play from the start label again. */
  function restart() {
    const label = allLabels.find(each => each.public && each.name === draft.entryLabel);
    chooseFocus(draft.entryLabel);
    if (!label) return;
    if (entireFile || label.included) navigateLine(label.line, false);
    else pendingJump.current = label.line;
  }
  function navigateTrack(track: NavTrack, how: { pick: boolean; focus: boolean }) {
    const line = track.label?.line ?? track.line;
    if (how.pick) {
      if (layout === 'score' && how.focus) setLayout('both');
      selectNotes(model?.byTrack.get(track.track)?.notes ?? [], 'replace');
    }
    if (line) showLine(line, how.focus);
  }
  function selectInPlayer(preservePlayback = false) {
    const selected = focusSymbol;
    // Add the label to the player's name when it isn't the start label. A bare label says
    // little (every DS sequence file starts at SEQ).
    const name = selected === draft.entryLabel ? sound.name : `${sound.name} · ${activeName}`;
    player.selectSequence(archive.id, { ...sound, name }, async () => {
      const result = await window.desktop.prepareSequencePreview(archive.id, sound.sound_id, {
        source: draft.text, entryLabel: draft.entryLabel, focusLabel: selected, fingerprint: draft.document.details.fingerprint!,
      });
      if (!result || 'error' in result) throw new Error(result && 'error' in result ? result.error : 'Archive unavailable. Reopen it.');
      return { selection: { sequenceDraft: result.token }, name: `${name}${draftChanged(draft) ? ' · Draft' : ''}` };
    }, { focusLabel: selected, archiveEntry: selected === draft.entryLabel, preservePlayback, archiveName: sound.name });
  }
  // Selecting a label only sets the transport target. Compiling and decoding wait for Play.
  const lastSelectedFocus = useRef<string | null>(null);
  useEffect(() => {
    // Idempotent under StrictMode's double mount.
    selectInPlayer(lastSelectedFocus.current === null || lastSelectedFocus.current === focusSymbol);
    lastSelectedFocus.current = focusSymbol;
  }, [archive.id, sound.sound_id, player, draft, focusSymbol]);
  // ⌘P and the Notes shortcuts anywhere in the editor. The code's own keymap handles them first.
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'p') { event.preventDefault(); setPalette(true); }
      else if ((event.metaKey || event.ctrlKey) && event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')
        && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
        noteEdit.current('transpose', (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 12 : 1));
      }
    };
    // Also when nothing has focus, like after a click on the page background.
    const inEditor = (event: KeyboardEvent) => event.target === document.body || (event.target instanceof Node && Boolean(body.current?.parentElement?.contains(event.target)));
    const listener = (event: KeyboardEvent) => { if (inEditor(event)) keydown(event); };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const { layout, setLayout, shown, scoreless, body, scorePanel, height, scoreHeight, dragging, startSplit, moveSplit, endSplit, toggleLayout, keySplit } = useEditorSplit(draft, model, score.status);

  const openDrafts = openDraftsOf(drafts, archive.id);
  const details = draft.document.details;
  const fileName = sequenceFileName(details);
  const cursorLine = view.current && cursor.line <= view.current.state.doc.lines ? view.current.state.doc.line(cursor.line).text : '';
  const hint = commandHint(draft.document.vocabulary, cursorLine);
  const plays = cursorNotes.size && model ? (() => {
    const notes = [...cursorNotes].map(index => model.score.notes[index]!).sort((a, b) => a.at - b.at);
    return `Plays ${notes.length === 1 ? 'once' : `${notes.length}×`}, first in bar ${barOf(model, notes[0]!.at)}`;
  })() : '';
  const references = referenceSymbol && flow?.valid ? flow.references.get(referenceSymbol) : null;
  const canPlay = !busy && !checking && Boolean(validation?.valid) && Boolean(validation?.flow?.labels.some(label => label.symbol === focusSymbol));
  const playHint = busy ? 'Applying…' : checking ? 'Checking the MML…' : !validation?.valid ? 'Fix MML errors to play the draft.' : `${activeName} isn't in the draft`;
  const validationLabel = busy ? 'Working…' : checking ? 'Checking' : !validation ? 'Unavailable' : errors ? `${errors} error${errors === 1 ? '' : 's'}`
    : problems.length ? `${problems.length} warning${problems.length === 1 ? '' : 's'}` : 'No issues';
  const entryMissing = !startLabels.includes(draft.entryLabel);
  const applyHint = !dirty ? 'Nothing to apply: the draft is the archive\'s version' : busy ? 'Applying…' : checking ? 'Checking the MML…'
    : !validation?.valid ? 'Fix MML errors to apply changes.'
    : !entryExists ? `Pick the label the sound starts at (Starts at): ${draft.entryLabel} isn't a label of the MML any more`
    : 'Put the draft into the archive (save the archive to keep it)';
  // On the DS an SSAR's MML is the whole archive with every sound in it.
  const sequenceArchive = details.file?.kind === 'SSAR';
  const noteTarget = notesMenu && view.current ? (() => {
    const lines = noteLines(view.current);
    return { count: selectedNoteCount(view.current, lines), picked: Boolean(lines), cursor: !lines && view.current.state.selection.ranges.every(range => range.empty) };
  })() : null;
  const fileSounds = details.file?.sounds.length ?? 0;
  const access = useSidebarAccess('left');
  const startsAt = useRef<HTMLSelectElement>(null);
  const exportSource = () => {
    void window.desktop.exportSequenceSource(archive.id, sound.sound_id, draft.text, draft.entryLabel).catch(reason => setError(errorMessage(reason)));
  };
  const find = () => { if (shown === 'score') setLayout('both'); if (view.current) openSearchPanel(view.current); };
  const toggleKeyboard = () => { draft.keyboardOpen = !keyboardOpen; setKeyboardOpen(!keyboardOpen); };
  const scopeButtons = <ScopeButtons entireFile={entireFile} checking={checking} activeName={activeName} setScope={setScope} />;
  const tools = <EditorTools view={view} busy={busy} platform={archive.platform} notesMenu={notesMenu} setNotesMenu={setNotesMenu} notesRef={notesRef} noteTarget={noteTarget}
    noteEdit={noteEdit} moreMenu={moreMenu} setMoreMenu={setMoreMenu} moreRef={moreRef} keyboardOpen={keyboardOpen} toggleKeyboard={toggleKeyboard}
    find={find} exportSource={exportSource} scope={scopeButtons} />;
  const staleBanner = stale && (sequenceArchive
    // For an SSAR, keeping the draft would revert edits applied to its other sounds since. Only offer reload.
    ? <div className={styles.confirm} role="alert" data-archive data-score-banner><span>Sequence archive changed. Applying this draft overwrites newer changes to every sound in it.</span>
      <button className={styles.primary} onClick={onReload}>Discard draft</button>
      <button onClick={() => { void keepDraft(); }} title="Applying the draft then replaces the whole archive with it, the other sounds' changes since too">Keep draft</button></div>
    : <div className={styles.confirm} role="alert" data-score-banner><span>Sequence changed. Applying this draft overwrites the newer version.</span>
      <button onClick={() => { void keepDraft(); }} title="Go on with the draft, which replaces the archive's version once applied">Keep draft</button>
      <button onClick={onReload}>Discard draft</button></div>);
  return <>
    <SidebarTakeover side="left" title={sound.name} label="Sequence"
      hint={`${sound.name}\nPlays ${fileName}${details.file ? ` · ${formatBytes(details.file.size)}` : ''}${sequenceArchive ? `, a sequence archive of ${fileSounds.toLocaleString('en-US')} sounds`
        : fileSounds > 1 ? ` · shared by ${fileSounds.toLocaleString('en-US')} sounds` : ''}`}>
      <SequenceNavigator soundName={sound.name} player={player} documentId={archive.id} soundId={sound.sound_id} labels={allLabels} focusSymbol={focusSymbol} entryLabel={draft.entryLabel} cursorLine={cursor.line}
        entireFile={entireFile} labelTracks={labelTracks} callers={callers} otherSounds={otherSounds} score={model} toLine={toCurrent}
        startsAt={<StartsAt value={draft.entryLabel} labels={startLabels} missing={entryMissing} warn={entryMissing && !checking} busy={busy} followed={entryFollowed}
          selectRef={startsAt} onChange={chooseEntry} />}
        onLabel={navigateLabel} onLine={navigateLine} onRestart={restart} onLeave={() => view.current?.focus()} />
    </SidebarTakeover>
    <EditorHeader soundName={sound.name} fileName={fileName} fileSounds={fileSounds} labelSymbol={activeLabel?.symbol ?? focusSymbol} activeName={activeName}
      onBack={onBack} onPalette={() => setPalette(true)} entireFile={entireFile} checking={checking} setScope={setScope} scope={scopeButtons}
      openDrafts={openDrafts} drafts={drafts} onOpen={onOpen} entryLabel={draft.entryLabel} entryMissing={entryMissing}
      onPickStart={() => { access?.show(); window.setTimeout(() => startsAt.current?.focus(), 60); }}
      scoreless={scoreless} shown={shown} setLayout={setLayout} busy={busy}
      pillState={busy || checking ? 'checking' : !validation ? 'off' : errors ? 'error' : problems.length ? 'warning' : 'ok'} validationLabel={validationLabel}
      showProblems={showProblems} onToggleProblems={() => { if (shown === 'score' && !showProblems) setLayout('both'); setShowProblems(value => !value); }} errors={errors}
      dirty={dirty} confirmRevert={confirmRevert} setConfirmRevert={setConfirmRevert} revertRef={revertRef} revert={revert}
      applied={applied} canApply={canApply} applyHint={applyHint} apply={() => { void apply(); }} />
    <div className={styles.body} ref={body} data-layout={shown}>
      {/* The score's bar holds the transport and the tools. It stays at the top in
          every layout. With code alone or a host without scores only the bar shows */}
      <div className={styles.scorePanel} ref={scorePanel} data-collapsed={shown === 'code' || undefined} data-alone={shown === 'score' || undefined}
        style={{ height: shown === 'both' ? scoreHeight : undefined }}>
        <ScoreView archive={archive} sound={sound} player={player} model={model} status={score.status} message={score.message} prefs={prefs}
          selected={selectedNotes} cursorNotes={cursorNotes} changedNotes={changedNotes} pulse={pulse} reveal={reveal}
          canPlay={canPlay} playHint={playHint} dirty={dirty} label={activeName}
          onSelect={selectNotes} onReveal={line => jump(toCurrent(line), false)} toLine={toCurrent}
          onPlay={(at, tracks) => { void playFrom(at, tracks); }}
          onPlayOriginal={() => { void player.play(archive.id, sound, 0, false, undefined, {}); }}
          onAudition={audition} onProblems={() => { if (shown === 'score') setLayout('both'); setShowProblems(true); }} onRetry={score.retry}
          follow={followCode} onFollow={setFollow} editor={() => view.current} editing={noteEditing}
          onTrackCode={track => { const each = navTracks.find(item => item.track === track); if (each) navigateTrack(each, { pick: true, focus: true }); }}
          tools={tools} banner={staleBanner || undefined} />
      </div>
      {/* Drag to resize, to an end to fold a pane. Double-click toggles a single pane */}
      {!scoreless && <div className={styles.split} data-dragging={dragging || undefined}
        title="Drag to give the score or the code more room. Double-click for the code alone, or both again"
        onPointerDown={startSplit} onPointerMove={moveSplit} onPointerUp={endSplit} onPointerCancel={endSplit}
        onDoubleClick={toggleLayout}>
        <div className={styles.grip} role="separator" aria-orientation="horizontal" aria-label="Resize the score" tabIndex={0}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown === 'code' ? 0 : shown === 'score' ? 100 : Math.round(scoreHeight / height * 100)}
          aria-valuetext={shown === 'code' ? 'Code only' : shown === 'score' ? 'Score only' : `Score: ${Math.round(scoreHeight / height * 100)}%`}
          onKeyDown={keySplit}><span /></div>
      </div>}
      <div className={styles.codePanel} hidden={shown === 'score'}>
          <div className={styles.editorColumn}><div className={styles.code} ref={host} data-mml-host />
            {referenceSymbol && <section className={styles.referencePanel} aria-label={`References to ${referenceSymbol}`} onKeyDown={event => {
              if (event.key === 'Escape') { event.stopPropagation(); setReferenceSymbol(null); view.current?.focus(); }
            }}>
              <header><strong>{references ? `${references.sounds.length + references.commands.length} reference${references.sounds.length + references.commands.length === 1 ? '' : 's'}` : checking ? 'Checking references…' : 'References unavailable'}</strong><span title={referenceSymbol}>{referenceSymbol}</span>
                <button aria-label="Close references" onClick={() => { setReferenceSymbol(null); view.current?.focus(); }}>×</button></header>
              <div className={styles.referenceList}>
                {references?.sounds.map(item => <button key={`sound-${item.soundId}`} onClick={() => {
                  setReferenceSymbol(null); onOpen({ sound_id: item.soundId, name: item.name, sound_type: 'SEQ', group_name: null, player_index: item.playerId });
                }}><small>Sound {item.soundId}</small><span>{item.name}</span><small>Archive entry</small></button>)}
                {references?.commands.map(edge => <button key={`source-${edge.from}`} onClick={() => {
                  setJumpHistory(history => [...history.slice(-31), references.label.pos]); jump(view.current!.state.doc.lineAt(edge.from).number);
                }}><small>{edge.kind === 'call' ? 'Call' : edge.kind === 'track' ? `Track ${edge.track}` : 'Jump'} · Ln {view.current!.state.doc.lineAt(edge.from).number}</small>
                  <span>{view.current!.state.doc.lineAt(edge.from).text.trim()}</span><small>{edge.conditional ? 'Conditional' : 'Source'}</small></button>)}
                {references && !references.sounds.length && !references.commands.length && <p>No references to this label.</p>}
                {!references && !checking && <p>{validation?.valid ? 'Label missing. Choose another label.' : 'Fix the source errors to show references.'}</p>}
              </div>
            </section>}
            {showProblems && <div className={styles.problems} role="region" aria-label="Sequence diagnostics">
              {!problems.length ? <p>No issues.</p> : problems.map((problem, i) => <button key={i} data-error={problem.severity === 'error'} onClick={() => jump(problem.line)}>
                <span>{problem.severity === 'error' ? '●' : '△'} Line {problem.line}{problem.column ? `:${problem.column}` : ''}</span>{problem.message}
              </button>)}
            </div>}
          </div>
      </div>
    </div>
    {(error || notice) && <div className={styles.message} data-error={Boolean(error)} role={error ? 'alert' : 'status'}><span>{error || notice}</span>
      {/* The host confirms with the user. If cancelled the refusal stays */}
      {refused && error && <button onClick={() => { void window.desktop.setSafeMode(archive.id, false).then(off => { if (off) { setRefused(false); setError(''); } }); }}>Turn off safe mode</button>}
      <button className={styles.dismiss} aria-label="Dismiss" onClick={() => { setError(''); setNotice(''); }}>×</button></div>}
    {keyboardOpen && <SequenceKeyboard documentId={archive.id} soundId={sound.sound_id} focusLabel={focusSymbol} revision={archive.editRevision} transport={player}
      preferences={draft.keyboardPreferences ??= { keyCount: 61, live: true, octave: 4 }} />}
    <footer className={styles.status}><span data-dirty={dirty || undefined}>{dirty ? `Draft · not applied${changed.changed.size ? ` · ${changed.changed.size} line${changed.changed.size === 1 ? '' : 's'} changed` : ''}` : archive.dirty ? 'Archive has unsaved changes' : 'Archive version'}</span>
      {jumpHistory.length > 0 && <button className={styles.returnJump} onClick={() => {
        const editor = view.current, pos = jumpHistory.at(-1)!;
        setJumpHistory(history => history.slice(0, -1));
        if (editor) jump(editor.state.doc.lineAt(Math.min(pos, editor.state.doc.length)).number);
      }}>Return to jump</button>}
      {hint && <span className={styles.commandHint} title={hint}>{hint}</span>}
      {plays && <span className={styles.plays} title="How often the score plays the note of this line, and where first. ⌘↩ (Ctrl+Enter) plays from there">{plays}</span>}
      <span className={styles.cursor}>Ln {cursor.line.toLocaleString('en-US')}, Col {cursor.column} <span>{draft.document.dialect}</span></span>
    </footer>
    {palette && <LabelPalette labels={allLabels} focusSymbol={focusSymbol} entireFile={entireFile}
      onPick={pickLabel} onClose={() => { setPalette(false); }} />}
  </>;
}
