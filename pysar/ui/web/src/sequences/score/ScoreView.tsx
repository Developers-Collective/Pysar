import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { ArchiveDocument, SoundRow } from '../../../shared/archives';
import type { PreviewSelection } from '../../../shared/playback';
import type { SoundPlayer } from '../../sounds/SoundPlayer';
import { AuditionIcon, FollowIcon, LoopIcon, MinusIcon, PauseIcon, PlayIcon, PlusIcon, SmallCloseIcon, SnapIcon } from '../../icons';
import { formatPlaybackTime as time } from '../../sounds/playerTime';
import { barOf, rangeStep, withOverlay, type ScoreModel } from './scoreModel';
import { clamp, plural } from '../../common';
import { drawLane, drawNavigator, drawRuler, themeTokens, type Live, type Playback } from './scoreDrawing';
import type { EditorView } from '@codemirror/view';
import { NoteGestures } from './editing/noteGestures';
import { GRIDS, gridTicks, type Grid, type NoteOverlay } from './editing/noteOverlay';
import type { NoteEditing } from './editing/useNoteEditing';
import { useScoreUndo } from './editing/useScoreUndo';
import { EventLanes, rowsEnd, spaceRows, useEventLanes } from './EventLanes';
import { layoutLanes, VELOCITY_STRIP } from './laneLayout';
import { MAX_PPS, useScoreViewport } from './useScoreViewport';
import { reducedMotion, useScorePointer } from './useScorePointer';
import { Flag, flagsOf } from './scoreFlags';
import { LaneHeader } from './LaneHeader';
import { Navigator, Placeholder, ScoreState } from './ScoreParts';
import styles from './Score.module.css';

// The editor's score: a bar ruler over one lane per track, each openable as a piano roll. Plays
// and seeks like the inspector's timeline and zooms with pinch or ⌘-scroll. Every note is tied to
// its MML line: picking notes highlights their lines and the cursor line rings its notes. Each
// lane is a canvas drawn at most once a frame (scoreDrawing.ts). A range picked on the ruler
// plays to its end, repeatedly while Loop is on.

/** Saved score view state. expanded stays null until the user toggles a lane. Until then small scores open every lane. */
export interface ScorePrefs { expanded: number[] | null; pps: number | null; scroll: number; follow: boolean; audition: boolean; grid?: Grid }
export const defaultScorePrefs = (): ScorePrefs => ({ expanded: null, pps: null, scroll: 0, follow: true, audition: true });
const FEW_TRACKS = 3;
export type ScoreStatus = 'loading' | 'ready' | 'updating' | 'stale' | 'error' | 'missing';

export interface ScoreViewProps {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer;
  model: ScoreModel | null; status: ScoreStatus;
  /** Why the score is stale or missing. */
  message: string;
  prefs: ScorePrefs;
  selected: ReadonlySet<number>;
  /** Notes played by the cursor's line. */
  cursorNotes: ReadonlySet<number>;
  /** Notes of lines changed since the last apply. */
  changedNotes: ReadonlySet<number>;
  /** Notes to flash briefly, like those an apply just wrote. */
  pulse: { notes: ReadonlySet<number>; at: number } | null;
  /** Bumped when the user moves the cursor. Scrolls the line's notes into view. */
  reveal: number;
  canPlay: boolean; playHint: string; dirty: boolean;
  label: string;
  onSelect(notes: number[], mode: 'replace' | 'toggle' | 'add'): void;
  /** Reveals a score line in the code. */
  onReveal(line: number): void;
  /** Maps a score line to the current text. */
  toLine(line: number): number;
  onPlay(at: number, tracks?: number[]): void;
  onPlayOriginal(): void;
  onAudition(track: number, key: number, velocity: number, seconds: number): void;
  onProblems(): void;
  /** Requests the score again after a failure. */
  onRetry(): void;
  /** Content at the start of the bar, before the transport. */
  lead?: ReactNode;
  /** The editor's tools, placed in the bar between the selection info and grid/zoom. */
  tools?: ReactNode;
  /** An editor prompt under the bar, like "archive changed". Takes room from the lanes so nothing shifts. */
  banner?: ReactNode;
  /** Editor-owned Follow switch covering both the score and the code. */
  follow?: boolean;
  onFollow?(on: boolean): void;
  /** The code editor that event lane edits dispatch to. */
  editor?: () => EditorView | null;
  /** Note editing for open lanes (editing/useNoteEditing.ts). */
  editing?: NoteEditing;
  /** A lane header's code button: shows where the track starts and picks its notes. */
  onTrackCode?(track: number): void;
}

interface Coarse { current: boolean; status: string; tracks: number[] | null; options: number[] | null; looping: boolean; draft: boolean }

export function ScoreView(props: ScoreViewProps) {
  const { archive, sound, player, prefs, status } = props;
  // Overlay for a drag in progress or edits whose score hasn't arrived yet.
  const [dragOverlay, setDragOverlay] = useState<NoteOverlay | null>(null);
  const editingOverlay = props.editing?.overlay ?? null;
  const model = useMemo(() => props.model ? withOverlay(props.model, dragOverlay ?? editingOverlay) : null, [props.model, dragOverlay, editingOverlay]);
  const gestures = useRef(new NoteGestures());
  // Snap grid for moving, drawing and resizing notes.
  const [grid, setGrid] = useState<Grid>(prefs.grid ?? '1/16');
  const step = props.model ? gridTicks(grid, props.model.score.timebase || 48) : 1;
  useEffect(() => { prefs.grid = grid; }, [grid, prefs]);
  const root = useRef<HTMLDivElement>(null);
  // With focus in the score, Undo and Redo go to the code since score edits are code edits.
  useScoreUndo(root, props.editor);
  const lanesScroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const rulerCanvas = useRef<HTMLCanvasElement>(null);
  const navigatorCanvas = useRef<HTMLCanvasElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const marquee = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const canvases = useRef(new Map<number, HTMLCanvasElement>());
  const leds = useRef(new Map<number, HTMLSpanElement>());
  // Position goes straight to the playhead and lanes many times a second without rendering.
  // Coarser state like the current sound or its tracks re-renders.
  const playback = useRef<Playback>({ position: null, playing: false });
  const live = useRef<Live>(null!);
  const { size, narrow, headerWidth, width, scale, pps, setPps, zoom, fitted, setScroll, maxScroll, left, zoomBy } = useScoreViewport({ root, lanesScroller, body, live, playback, model, prefs });
  const [expanded, setExpanded] = useState(() => new Set(prefs.expanded ?? []));
  const [chosen, setChosen] = useState(prefs.expanded !== null);
  // Open every lane of a small score until the user toggles one.
  const shown = useMemo(() => !chosen && model && model.tracks.length <= FEW_TRACKS ? new Set(model.tracks.map(track => track.track)) : expanded,
    [chosen, model, expanded]);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [cursor, setCursor] = useState(0);
  const [ownFollow, setOwnFollow] = useState(prefs.follow);
  const follow = props.follow ?? ownFollow, setFollow = props.onFollow ?? setOwnFollow;
  const [audition, setAudition] = useState(prefs.audition);
  const [pendingHeard, setPendingHeard] = useState<number[] | null>(null);
  const [coarse, setCoarse] = useState<Coarse>({ current: false, status: 'idle', tracks: null, options: null, looping: false, draft: false });
  useEffect(() => { prefs.pps = pps; prefs.scroll = left; prefs.follow = follow; prefs.audition = audition; prefs.expanded = chosen ? [...expanded] : null; });

  const events = useEventLanes(props.model);
  const lanesRoom = Math.max(0, size.lanes - events.room(shown));
  const strip = props.editing ? VELOCITY_STRIP : 0;
  const laneRows = useMemo(() => layoutLanes(model?.tracks ?? [], shown, lanesRoom, strip), [model, shown, lanesRoom, strip]);
  const rows = useMemo(() => spaceRows(laneRows, events), [laneRows, events]);
  const total = rowsEnd(rows, events);

  const heard = coarse.current && coarse.tracks ? coarse.tracks : pendingHeard;
  const [intro] = useState(() => ({ at: 0, model: null as ScoreModel | null }));
  const tween = useRef<Live['tween']>(null);
  const previous = useRef<ScoreModel | null>(null);
  if (previous.current !== model) {
    // Animate an edit that moved a few notes. Skip it for another sequence or a large change.
    const before = previous.current?.score.notes, after = model?.score.notes;
    const moved = before && after && before.length === after.length ? after.reduce((sum, note, i) => sum + Number(note.key !== before[i]!.key || note.at !== before[i]!.at), 0) : Infinity;
    tween.current = moved > 0 && moved <= 96 && !reducedMotion() ? { from: before!, at: performance.now() } : null;
    // The overlay already shows this edit's result, only with other indices. Don't animate.
    if (previous.current?.base && model && !model.base) tween.current = null;
    if (model && !intro.model) { intro.model = model; intro.at = reducedMotion() ? 0 : performance.now(); }
    previous.current = model;
  }
  live.current = {
    model, rows, width, zoom, left, selected: props.selected, cursorNotes: props.cursorNotes, changedNotes: props.changedNotes,
    pulse: props.pulse, range, heard: heard ? new Set(heard) : null, playback: playback.current, cursor,
    hover: live.current?.hover ?? null, stale: status === 'stale' || status === 'error', intro: intro.at, tween: tween.current,
    edit: props.editing && !props.editing.off ? { step, velocity: index => props.editing!.velocityOf(index), edge: gestures.current.edge } : null,
  };

  const frame = useRef(0);
  const requestDraw = () => { if (!frame.current) frame.current = requestAnimationFrame(() => { frame.current = 0; draw(); }); };
  function draw() {
    const now = performance.now();
    const state = live.current;
    let again = false;
    const dpr = window.devicePixelRatio || 1;
    const tokens = themeTokens(root.current ?? document.documentElement);
    if (state.model) {
      for (const row of state.rows) {
        const canvas = canvases.current.get(row.track.track);
        if (canvas && drawLane(canvas, row, state, tokens, dpr, now)) again = true;
      }
    }
    if (rulerCanvas.current) drawRuler(rulerCanvas.current, state, tokens, dpr);
    if (navigatorCanvas.current) drawNavigator(navigatorCanvas.current, state, tokens, dpr);
    if (body.current) { body.current.dataset.pps = String(state.zoom); body.current.dataset.scroll = String(state.left * state.zoom); }
    if (again) requestDraw();
  }
  useLayoutEffect(() => { requestDraw(); });
  useEffect(() => () => { cancelAnimationFrame(frame.current); frame.current = 0; }, []);

  const placePlayhead = () => {
    const state = live.current, position = playback.current.position;
    const element = playhead.current;
    if (element) {
      const x = position === null ? null : (position - state.left) * state.zoom;
      element.hidden = x === null || x < -2 || x > state.width + 2;
      if (x !== null) element.style.transform = `translateX(${x}px)`;
    }
    if (readout.current) {
      const at = position ?? state.cursor;
      readout.current.textContent = state.model ? `${time(at)}  ·  Bar ${barOf(state.model, at)}` : time(at);
    }
  };
  useEffect(() => {
    const update = () => {
      const snapshot = player.getSnapshot();
      const current = snapshot.documentId === archive.id && snapshot.sound?.sound_id === sound.sound_id;
      const active = current && ['playing', 'paused', 'loading'].includes(snapshot.status);
      playback.current = { position: active ? snapshot.position : null, playing: current && snapshot.status === 'playing' };
      live.current.playback = playback.current;
      const next: Coarse = { current, status: current ? snapshot.status : 'idle', tracks: current ? snapshot.selection.tracks ?? null : null,
        options: current && snapshot.options ? snapshot.options.tracks.map(track => track.id) : null, looping: snapshot.looping, draft: Boolean(snapshot.selection.sequenceDraft) };
      setCoarse(old => JSON.stringify(old) === JSON.stringify(next) ? old : next);
      const on = new Set(current ? snapshot.noteTracks.filter(each => /[1-9a-f]/i.test(each.keys)).map(each => each.track) : []);
      for (const [track, led] of leds.current) led.toggleAttribute('data-on', on.has(track));
      placePlayhead();
      followPlayhead();
      stepRange(current);
      requestDraw();
    };
    update();
    return player.subscribe(update);
  }, [player, archive.id, sound.sound_id]);
  // The ruler range Play started from. At its end it restarts with Loop on, else pauses at its start.
  // A seek elsewhere, another sound or the end releases it.
  const rangePlays = useRef<readonly [number, number] | null>(null);
  useEffect(() => {
    const armed = rangePlays.current;
    if (armed && (!range || armed[0] !== range[0] || armed[1] !== range[1])) rangePlays.current = null;
  }, [range]);
  function stepRange(current: boolean) {
    const stretch = rangePlays.current, snapshot = player.getSnapshot();
    if (!stretch) return;
    // Idle sits between selecting a draft and playing it. Keep the range.
    if (!current || snapshot.status === 'ended' || snapshot.status === 'error') { rangePlays.current = null; return; }
    if (snapshot.status !== 'playing' || !snapshot.documentId || !snapshot.sound) return;
    const step = rangeStep(stretch, snapshot.position);
    if (step === 'outside') rangePlays.current = null;
    else if (step === 'end') void player.play(snapshot.documentId, snapshot.sound, stretch[0], !snapshot.looping, undefined, snapshot.selection);
  }
  useLayoutEffect(placePlayhead);
  useEffect(() => { player.prepareOptions(); }, [player, coarse.status, coarse.current]);

  // One player subscription for the component's lifetime. It reads the latest render through refs.
  const followRef = useRef(follow);
  followRef.current = follow;
  function followPlayhead() {
    const state = live.current, position = playback.current.position;
    if (!followRef.current || !playback.current.playing || position === null || !state.model) return;
    const span = state.width / state.zoom;
    if (span >= state.model.scale - 0.001) return;
    const x = (position - state.left) / span;
    if (x > 0.92 || x < 0) setScroll(clamp(position - span * 0.08, 0, state.model.scale - span));
  }

  // Scroll the cursor line's notes into view unless one is visible.
  useEffect(() => {
    if (!props.reveal || !model || fitted) return;
    const notes = [...props.cursorNotes].map(index => model.score.notes[index]!).filter(Boolean);
    if (!notes.length) return;
    const span = width / zoom;
    if (notes.some(note => note.end >= left && note.at <= left + span)) return;
    const first = notes.reduce((a, b) => a.at <= b.at ? a : b);
    setScroll(clamp(first.at - span * 0.2, 0, maxScroll));
  }, [props.reveal]);

  const current = coarse.current && ['playing', 'paused', 'loading'].includes(coarse.status);
  const playing = coarse.current && (coarse.status === 'playing' || coarse.status === 'loading');
  function seekOrSet(at: number) {
    setCursor(at);
    if (current && player.getSnapshot().duration !== null) player.seek(at);
  }
  /** Resumes where paused, unless a range is picked elsewhere. Then it plays the range. */
  function togglePlay() {
    const position = playback.current.position;
    const inRange = Boolean(range && position !== null && position >= range[0] - 0.05 && position < range[1]);
    if (current && (playing || !range || inRange || !props.canPlay)) {
      if (range && !playing && inRange) rangePlays.current = range;
      player.toggle();
    } else if (props.canPlay) {
      rangePlays.current = range;
      props.onPlay(range ? range[0] : cursor, heard ?? undefined);
    }
  }

  const pointer = useScorePointer({ props, model, rows, zoom, left, scale, width, total, size, step, audition, root, body, rulerCanvas, marquee, tooltip,
    live, gestures, setDragOverlay, setRange, setCursor, seekOrSet, requestDraw });
  const { timeAtX, hitNote, gestureContext } = pointer;

  // Mute and solo like the player bar's mixer, applied live while this sound plays.
  function hear(next: number[]) {
    const all = model?.tracks.map(track => track.track) ?? [];
    const sorted = all.filter(track => next.includes(track));
    if (!sorted.length) return;
    const tracks = sorted.length === all.length ? undefined : sorted;
    const snapshot = player.getSnapshot();
    if (coarse.current && coarse.options && current) {
      const selection: PreviewSelection = { ...(snapshot.selection.sequenceDraft ? { sequenceDraft: snapshot.selection.sequenceDraft } : {}),
        ...(snapshot.selection.variation ? { variation: snapshot.selection.variation } : {}), ...(tracks ? { tracks: tracks.filter(track => coarse.options!.includes(track)) } : {}) };
      player.selectPlayback(selection);
    }
    setPendingHeard(tracks ?? null);
  }
  const allTracks = model?.tracks.map(track => track.track) ?? [];
  const heardSet = heard ? new Set(heard) : null;
  const mute = (track: number) => hear(heardSet ? (heardSet.has(track) ? heard!.filter(each => each !== track) : [...heard!, track]) : allTracks.filter(each => each !== track));
  const solo = (track: number) => hear(heardSet && heard!.length === 1 && heard![0] === track ? allTracks : [track]);

  function toggleExpanded(track: number) {
    const next = new Set(shown);
    if (next.has(track)) next.delete(track); else next.add(track);
    setExpanded(next); setChosen(true);
  }

  const selectedNotes = model ? [...props.selected].map(index => model.score.notes[index]!).filter(Boolean) : [];
  const selectedLines = [...new Set([...props.selected].flatMap(index => {
    const note = model?.score.notes[index];
    if (!note) return [];
    const line = note.ghost || note.edited ? props.editing?.info(index)?.line ?? props.toLine(note.line) : props.toLine(note.line);
    return line ? [line] : [];
  }))].sort((a, b) => a - b);
  const flags = model ? flagsOf(model, left, zoom, width) : [];
  const loop = model?.loop ?? null;
  const tempos = model ? [...new Set(model.score.tempo.map(each => Math.round(each.bpm)))] : [];
  const hasNotes = Boolean(model?.score.notes.length);
  // Without flags, give the flag row's room to the lanes.
  const flagless = !loop && !flags.length && !model?.score.holds;

  return <section ref={root} className={styles.score} aria-label="Score" tabIndex={-1} data-score data-score-ready={model ? '' : undefined}
    data-narrow={narrow || undefined} data-stale={live.current.stale || undefined} data-flagless={flagless || undefined}
    style={{ '--header': `${headerWidth}px` } as CSSProperties}
    onKeyDown={event => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.defaultPrevented) return;
      // Keys for picked notes: ↑ ↓ ← → ⌫ ⌘D ⌘A ⌘Z.
      const editing = event.target instanceof HTMLButtonElement && event.key !== 'Escape' ? null : gestureContext();
      if (editing && gestures.current.key(event, editing)) { event.preventDefault(); return; }
      if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); togglePlay(); }
      else if (event.key === 'Escape' && (props.selected.size || range)) { event.preventDefault(); props.onSelect([], 'replace'); setRange(null); }
      else if ((event.key === '=' || event.key === '+') && !event.metaKey) { event.preventDefault(); zoomBy(1.5); }
      else if (event.key === '-' && !event.metaKey) { event.preventDefault(); zoomBy(1 / 1.5); }
      // Bar buttons handle their own Enter.
      else if (event.key === 'Enter' && selectedNotes[0] && !(event.target instanceof HTMLButtonElement)) { event.preventDefault(); props.onReveal([...selectedNotes].sort((a, b) => a.line - b.line)[0]!.line); }
    }}>
    <div className={styles.bar}>
      {props.lead}
      <div className={styles.transport}>
        <button type="button" className={styles.play} data-playing={playing || undefined} disabled={!current && !props.canPlay}
          aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause (Space)'
            : range && (current || props.canPlay) ? 'Play selection (Space)'
            : current ? 'Resume (Space)' : props.canPlay
            ? `Play draft from ${props.label}${cursor > 0 ? `, from ${time(cursor)}` : ''} (Space)` : props.playHint}
          onClick={togglePlay}>
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <span className={styles.clock} ref={readout} title={'Where it plays: the time, and the bar and beat.\nBars are counted in 4/4: sequences don\'t store a meter.'} />
        {model && <span className={styles.length}>/ {time(model.scale)}</span>}
        {/* Loop lives in the player bar. A picked range repeats while it's on */}
        <button type="button" className={styles.tool} aria-pressed={follow} aria-label="Follow playback"
          title={props.onFollow ? follow ? 'Stop following playback'
            : 'Follow playback'
            : follow ? 'Stop following playback' : 'Follow playback'}
          onClick={() => setFollow(!follow)}><FollowIcon /></button>
        <button type="button" className={styles.tool} aria-pressed={audition} aria-label="Audition notes" title={audition ? 'Mute note preview' : 'Preview notes'}
          onClick={() => setAudition(!audition)}><AuditionIcon muted={!audition} /></button>
        {/* Pressed while the archive's version plays. The playhead follows that version */}
        {props.dirty && <button type="button" className={styles.original} aria-pressed={coarse.current && !coarse.draft && current}
          title={coarse.current && !coarse.draft && current ? 'The archive\'s version plays, without the draft\'s changes: the playhead follows it, which the draft\'s score may differ from. Click to hear it from the start again'
            : 'Hear the sound the way the archive has it, without the draft\'s changes'}
          aria-label="Hear original" onClick={props.onPlayOriginal}><span data-long>Hear original</span><span data-short>Original</span></button>}
      </div>
      <div className={styles.middle}>
        {selectedNotes.length > 0 && <span className={styles.selection} role="status">
          <span>{plural(selectedNotes.length, 'note')}</span>
          <span className={styles.selectionLines} title={selectedLines.slice(0, 40).join(', ')}>{selectedLines.length === 1 ? `line ${selectedLines[0]}` : `${selectedLines.length} lines`}</span>
          <button type="button" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => { props.onSelect([], 'replace'); setRange(null); }}>
            <SmallCloseIcon /></button>
        </span>}
        {model ? <ScoreState status={status} message={props.message} short={narrow} compact={size.width < 1100} onProblems={props.onProblems} />
          : status === 'missing' && <span className={styles.state} title="This version of Pysar's host doesn't work out scores: the MML, playing and the keyboard work as before">Score unavailable</span>}
        {props.editing?.notice && <span className={styles.notice} role="status" title={props.editing.notice}>{props.editing.notice}</span>}
      </div>
      {props.tools}
      {props.tools && <span className={styles.sep} aria-hidden="true" />}
      {props.editing && model && <label className={styles.snap} title={'The grid notes snap to as they move, as they\'re drawn and made longer. ⌥ while dragging: to the tick'}>
        <SnapIcon />
        <select aria-label="Grid" value={grid} onChange={event => setGrid(event.target.value as Grid)}>
          {GRIDS.map(each => <option key={each.grid} value={each.grid} title={each.title}>{each.label}</option>)}
        </select>
      </label>}
      <div className={styles.zoom} role="group" aria-label="Zoom">
        <button type="button" className={styles.tool} data-zoom="out" aria-label="Zoom out" title="Zoom out (−, or pinch)" disabled={fitted || !model} onClick={() => zoomBy(1 / 1.6)}>
          <MinusIcon /></button>
        <button type="button" className={styles.fit} aria-pressed={fitted} disabled={!model} onClick={() => { setPps(null); setScroll(0); }}>Fit</button>
        <button type="button" className={styles.tool} data-zoom="in" aria-label="Zoom in" title="Zoom in (+, or pinch / ⌘-scroll)" disabled={!model || zoom >= MAX_PPS} onClick={() => zoomBy(1.6)}>
          <PlusIcon /></button>
      </div>
    </div>
    {props.banner}

    {!(status === 'missing' && !model) && <div className={styles.grid}>
      <div className={styles.corner}>
        {model && <span title={tempos.length > 1 ? `Tempo from ${Math.min(...tempos)} to ${Math.max(...tempos)} BPM` : 'Tempo'}>♩ {tempos.length > 1 ? `${Math.min(...tempos)}–${Math.max(...tempos)}` : tempos[0] ?? '–'}</span>}
        {model && <span title={`${plural(model.score.notes.length, 'note')} on ${plural(model.tracks.length, 'track')}${model.score.truncated ? ', more than the score shows' : ''}`}>
          {plural(model.tracks.length, 'track')}{model.score.truncated ? '+' : ''}</span>}
      </div>
      <div className={styles.ruler} data-score-timeline role="slider" tabIndex={0} aria-label="Play from" aria-valuemin={0} aria-valuemax={Math.round(scale * 100) / 100}
        aria-valuenow={Math.round(cursor * 100) / 100} aria-valuetext={time(cursor)}
        title={'Click to play from here (while it plays, it goes there). Drag to pick a stretch and its notes: Play plays it to its end, over and over while Loop is on.\nBars are counted in 4/4: sequences don\'t store a meter.'}
        onPointerDown={pointer.onRulerDown} onPointerMove={pointer.onRulerMove} onPointerUp={pointer.onRulerUp} onPointerCancel={pointer.releaseRuler}
        onLostPointerCapture={pointer.releaseRuler}
        onDoubleClick={event => { if (props.canPlay && !current) props.onPlay(timeAtX(event.clientX), heard ?? undefined); }}
        onKeyDown={event => {
          if (!model) return;
          const step = model.timeAt(model.barTicks / 4) - model.timeAt(0);
          const move = { ArrowLeft: -step, ArrowRight: step, PageUp: -step * 4, PageDown: step * 4 }[event.key];
          if (move !== undefined) { event.preventDefault(); seekOrSet(clamp((playback.current.position ?? cursor) + move, 0, scale)); }
          else if (event.key === 'Home') { event.preventDefault(); seekOrSet(0); }
        }}>
        <canvas ref={rulerCanvas} className={styles.rulerCanvas} />
      </div>
      <div className={styles.flagsCorner} />
      <div className={styles.flags} data-score-timeline aria-label="Marks">
        {model?.score.holds && <span className={styles.holds} title="It ends holding its last notes, which sound until the game stops the sound">Holds its last notes</span>}
        {loop && <Flag x={(loop.start - left) * zoom} kind="loop" title={`The loop: from ${time(loop.start)} (bar ${barOf(model!, loop.start)}) to ${time(loop.end)}, where it plays again from here`}
          onClick={() => seekOrSet(loop.start)}><LoopIcon />Loop</Flag>}
        {flags.map(({ mark: flag, room, name }) => <Flag key={`${flag.kind}-${flag.at}-${flag.line}-${flag.name}`} x={Math.max(0, (flag.at - left) * zoom)} room={room} kind={flag.kind}
          title={`${flag.kind === 'tempo' ? 'Tempo change' : flag.name} · bar ${barOf(model!, flag.at)} · ${time(flag.at)}${flag.line ? ` · line ${props.toLine(flag.line)}` : ''}`}
          onClick={() => { if (flag.line) props.onReveal(flag.line); }}>{flag.kind === 'tempo' ? `♩ ${flag.name ?? ''}` : name}</Flag>)}
      </div>
      <div className={styles.lanes} ref={lanesScroller}>
        {!model ? <Placeholder status={status} message={props.message} onRetry={props.onRetry} />
          : !hasNotes ? <p className={styles.empty}>No track plays a note from {props.label}.</p>
            : <div className={styles.lanesContent} style={{ height: total }}>
              {rows.map(row => <LaneHeader key={row.track.track} row={row} narrow={narrow} muted={heardSet ? !heardSet.has(row.track.track) : false}
                soloed={Boolean(heardSet && heard!.length === 1 && heard![0] === row.track.track)} onExpand={() => toggleExpanded(row.track.track)}
                onMute={() => mute(row.track.track)} onSolo={() => solo(row.track.track)}
                led={element => { if (element) leds.current.set(row.track.track, element); else leds.current.delete(row.track.track); }}
                onKey={key => props.onAudition(row.track.track, key, 100, 0.6)}
                onCode={props.onTrackCode ? () => props.onTrackCode!(row.track.track) : undefined} />)}
              <div className={styles.body} ref={body} data-score-lanes data-score-timeline style={{ height: total }}
                onPointerDown={pointer.onBodyDown} onPointerMove={pointer.onBodyMove} onPointerUp={pointer.onBodyUp}
                onPointerCancel={pointer.cancelBodyDrag} onLostPointerCapture={pointer.cancelBodyDrag}
                onPointerLeave={pointer.onBodyLeave}
                onDoubleClick={event => {
                  // Draw a new note in an empty spot of an open lane.
                  const editing = gestureContext();
                  if (editing && gestures.current.doubleClick(event, editing)) return;
                  if (hitNote(event.clientX, event.clientY) === null && props.canPlay && !current) props.onPlay(timeAtX(event.clientX), heard ?? undefined);
                }}>
                {rows.map(row => <canvas key={row.track.track} className={styles.lane} data-score-lane={row.track.track}
                  data-low={row.expanded ? row.track.low : undefined} data-high={row.expanded ? row.track.high : undefined}
                  data-strip={row.strip || undefined}
                  ref={element => { if (element) canvases.current.set(row.track.track, element); else canvases.current.delete(row.track.track); }}
                  style={{ top: row.top, height: row.height }} />)}
                <div className={styles.marquee} ref={marquee} hidden />
              </div>
              <EventLanes layout={events} model={model} rows={rows} zoom={zoom} left={left} width={width} narrow={narrow}
                stale={status === 'stale' || status === 'error'} editor={props.editor} toLine={props.toLine} onReveal={props.onReveal}
                place={props.editing?.placeLine} step={step} />
            </div>}
      </div>
      <div className={styles.playhead} ref={playhead} hidden aria-hidden="true" />
      {!current && model && cursor > 0 && <div className={styles.cursor} aria-hidden="true" style={{ transform: `translateX(${(cursor - left) * zoom}px)` }}
        hidden={(cursor - left) * zoom < 0 || (cursor - left) * zoom > width} />}
    </div>}
    {model && !fitted && <Navigator canvas={navigatorCanvas} left={left} span={width / zoom} scale={scale} onScroll={at => setScroll(clamp(at, 0, maxScroll))} />}
    <div className={styles.tooltip} ref={tooltip} hidden role="tooltip" />
  </section>;
}
