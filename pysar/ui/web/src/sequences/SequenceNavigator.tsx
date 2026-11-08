import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from 'react';
import type { SequenceFlowLabel } from '../../shared/sequences';
import { RestartIcon, RowIcon, SearchIcon, SmallChevronDownIcon, SmallPlayIcon } from '../icons';
import type { SoundPlayer } from '../sounds/SoundPlayer';
import { commonPrefix } from './score/scoreDrawing';
import { visibleNotes, type ScoreModel } from './score/scoreModel';
import { labelAtLine, labelKind, outline, referencesText, startsText, tracksText, type LabelKind } from './navigatorModel';
import styles from './SequenceNavigator.module.css';

// The sequence editor's label outline. The editor puts it in the left sidebar with SidebarTakeover.
//
// On top sit the "Starts at" picker and the label the editor plays from if different. Below are a
// filter and a virtualized label list (order in navigatorModel.outline). The row with the cursor's
// label is marked, and rows whose code is sounding light up during playback. Esc clears the
// filter, then returns focus to the code.

export type NavLabel = SequenceFlowLabel & { line: number };
export interface NavTrack { track: number; instrument: string | null; label: NavLabel | null; line: number | null }
export interface NavCallers { count: number; from: { line: number; label: NavLabel | null }[] }
export interface NavSound { soundId: number; name: string; label: string | null }

export interface SequenceNavigatorProps {
  soundName: string;
  /** Lights up rows whose code is sounding while this sound plays. */
  player: SoundPlayer; documentId: string; soundId: number;
  /** Every label of the text at its current line. */
  labels: NavLabel[];
  /** focusSymbol is the label the editor runs from ("This sequence"). entryLabel is where the sound starts. */
  focusSymbol: string;
  entryLabel: string;
  /** The cursor's line. Its label's row is marked. */
  cursorLine: number;
  /** Entire file or just the shown sequence, as switched in the editor's top bar. */
  entireFile: boolean;
  /** Tracks that play each label, by symbol. */
  labelTracks: ReadonlyMap<string, readonly number[]>;
  callers: ReadonlyMap<string, NavCallers>;
  /** The file's other sounds. A label's hint names those that start there. */
  otherSounds: NavSound[];
  score?: ScoreModel | null;
  /** Maps a score line to the current text. */
  toLine(line: number): number;
  /** The StartsAt picker. The editor owns it for its messages and flash. */
  startsAt: ReactNode;
  /** Reveals a label in the code near the top. focus moves keyboard focus to the code. */
  onLabel(label: NavLabel, focus: boolean): void;
  /** Reveals a line typed into the filter. */
  onLine(line: number, focus: boolean): void;
  /** Plays from the sound's start label again. */
  onRestart(): void;
  /** Returns focus to the code, like Esc in an empty filter. */
  onLeave(): void;
}

type Row =
  /** start: this sound starts here. starts: other sounds that do. match: the sound name the filter matched. */
  | { type: 'label'; key: string; label: NavLabel; kind: LabelKind; start: boolean; starts: string[]; match: string | null }
  /** A line number typed into the filter. */
  | { type: 'line'; key: string; line: number };
const ROW = 26;

/** Gives StartsAt the navigator's sounds-by-label map. The editor renders StartsAt. */
const StartContext = createContext<{ soundsAt: ReadonlyMap<string, string[]>; soundName: string } | null>(null);

export const SequenceNavigator = memo(function SequenceNavigator(props: SequenceNavigatorProps) {
  const { labels, focusSymbol, entryLabel, entireFile, labelTracks, callers, otherSounds, score, soundName } = props;
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const number = /^\d+$/.test(words) ? Number(words) : null;
  const entry = labels.find(label => label.public && label.name === entryLabel) ?? null;
  const focus = labels.find(label => label.symbol === focusSymbol) ?? null;
  const soundsAt = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const sound of otherSounds) if (sound.label) result.set(sound.label, [...result.get(sound.label) ?? [], sound.name]);
    return result;
  }, [otherSounds]);
  const startContext = useMemo(() => ({ soundsAt, soundName }), [soundsAt, soundName]);
  const listed = useMemo(() => outline(labels, entireFile, focusSymbol), [labels, entireFile, focusSymbol]);
  const byLine = useMemo(() => [...listed].sort((a, b) => a.line - b.line), [listed]);

  // The names' common prefix is drawn muted and is the first part to truncate.
  const prefix = useMemo(() => commonPrefix(listed.map(label => label.name)), [listed]);
  const prefixed = (name: string) => {
    const quiet = prefix && name.length > prefix.length && name.startsWith(prefix) ? prefix : '';
    return <>{quiet && <span className={styles.prefix}>{quiet}</span>}<span>{name.slice(quiet.length)}</span></>;
  };
  const rows = useMemo(() => {
    const list: Row[] = [];
    if (number !== null && number >= 1) list.push({ type: 'line', key: 'line', line: number });
    for (const label of listed) {
      const starts = label.public ? soundsAt.get(label.name) ?? [] : [];
      // Match the symbol (local labels include their parent) or a sound that starts there.
      const named = !words || label.symbol.toLowerCase().includes(words);
      const match = named ? null : starts.find(name => name.toLowerCase().includes(words)) ?? null;
      if (!named && !match) continue;
      list.push({ type: 'label', key: `l${label.symbol}/${label.line}`, label, kind: labelKind(label, callers.get(label.symbol)?.from ?? []),
        start: label === entry, starts, match });
    }
    return list;
  }, [listed, words, number, soundsAt, callers, entry]);
  const found = rows.filter(row => row.type === 'label').length;

  // Virtualized list: render only the rows in view plus a margin.
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 400 });
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setView(old => old.height === element.clientHeight ? old : { ...old, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const first = Math.max(0, Math.floor(view.top / ROW) - 6), last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + 6);

  const [active, setActive] = useState<string | null>(null);
  const focusRow = useRef(false);
  const activeIndex = Math.max(0, rows.findIndex(row => row.key === active));
  /** Scrolls a row into view minimally, or to the middle with center. */
  function show(index: number, center = false) {
    const element = scroller.current;
    if (!element || !rows[index]) return;
    const top = index * ROW, bottom = top + ROW;
    const out = top < element.scrollTop || bottom > element.scrollTop + element.clientHeight;
    if (out && center) element.scrollTop = Math.max(0, top - (element.clientHeight - ROW) / 2);
    else if (top < element.scrollTop) element.scrollTop = top;
    else if (bottom > element.scrollTop + element.clientHeight) element.scrollTop = bottom - element.clientHeight;
    // Update the window now rather than on the scroll event so the row to focus gets rendered.
    const now = element.scrollTop;
    setView(old => old.top === now ? old : { ...old, top: now });
  }
  useEffect(() => {
    if (!focusRow.current) return;
    focusRow.current = false;
    scroller.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(active ?? '')}"]`)?.focus({ preventScroll: true });
  });
  /** Moves keyboard focus to a row. preview also reveals it in the code without taking focus. */
  function moveTo(index: number, preview: boolean) {
    const row = rows[index];
    if (!row) return;
    setActive(row.key); focusRow.current = true;
    show(index);
    if (preview) go(row, false);
  }
  function go(row: Row, focus: boolean) {
    if (row.type === 'line') props.onLine(row.line, focus);
    else props.onLabel(row.label, focus);
  }
  /** Esc clears the filter first, then returns to the code. */
  function escape() {
    if (query) { setQuery(''); filter.current?.focus(); }
    else props.onLeave();
  }
  function onListKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const step = ({ ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 } as Record<string, number>)[event.key];
    if (step !== undefined) {
      event.preventDefault();
      if (step < 0 && activeIndex === 0) { filter.current?.focus(); return; }
      moveTo(Math.max(0, Math.min(rows.length - 1, activeIndex + step)), Math.abs(step) === 1);
    } else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); moveTo(event.key === 'Home' ? 0 : rows.length - 1, false); }
    else if (event.key === 'Enter' || event.key === ' ') {
      const row = rows[activeIndex];
      if (!row) return;
      event.preventDefault();
      go(row, event.key === 'Enter');
    } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); escape(); }
  }

  // Keep the cursor's label in view unless the user is pointing at or focused in the list.
  const current = labelAtLine(byLine, props.cursorLine);
  const busy = useRef(false);
  const currentIndex = current ? rows.findIndex(row => row.type === 'label' && row.label === current) : -1;
  useEffect(() => { if (currentIndex >= 0 && !busy.current) show(currentIndex, true); }, [currentIndex]); // eslint-disable-line react-hooks/exhaustive-deps

  // Light up labels of the sounding notes directly in the DOM. Re-rendering at the player's rate would be too costly.
  const root = useRef<HTMLElement>(null);
  const { player, documentId, soundId } = props;
  const light = useRef(() => {});
  light.current = () => {
    const snapshot = player.getSnapshot();
    const here = snapshot.documentId === documentId && snapshot.sound?.sound_id === soundId && snapshot.status === 'playing';
    const on = new Set<string>();
    if (here && score) {
      const position = snapshot.position;
      for (const track of score.tracks) for (const index of visibleNotes(score, track, position, position)) {
        const note = score.score.notes[index]!;
        const label = note.at <= position && note.end > position ? labelAtLine(byLine, props.toLine(note.line)) : null;
        if (label) on.add(label.symbol);
      }
    }
    for (const row of root.current?.querySelectorAll<HTMLElement>('[data-symbol]') ?? []) row.toggleAttribute('data-on', on.has(row.dataset.symbol!));
  };
  useEffect(() => player.subscribe(() => light.current()), [player]);
  // Also after every render, for rows that just scrolled into view.
  useLayoutEffect(() => light.current());

  const filter = useRef<HTMLInputElement>(null);
  /** A row's hover hint: name, sounds starting there, references, line and tracks. */
  const hintOf = ({ label, kind, start, starts }: Extract<Row, { type: 'label' }>) => {
    const calls = callers.get(label.symbol);
    const startHere = [...start ? [soundName] : [], ...starts];
    const tracks = labelTracks.get(label.symbol) ?? [];
    const scope = label.symbol.includes('::') ? label.symbol.slice(0, label.symbol.lastIndexOf('::')) : null;
    // Name the label each reference is in. Use the symbol when it shares this label's name.
    const from = (calls?.from ?? []).map(each => ({ line: each.line,
      name: !each.label ? null : each.label.symbol === label.symbol ? label.name : each.label.name === label.name ? each.label.symbol : each.label.name }));
    return [
      scope ? `${label.name} (under ${scope})` : label.name,
      ...startHere.length ? [startsText(startHere)] : [],
      ...label === focus && !start ? [`The editor plays from it (${entry ? `${soundName} starts at ${entry.name}` : 'the sound starts elsewhere'})`] : [],
      // A start label with no references skips the "nothing goes to it" line.
      ...startHere.length && !from.length ? [] : [referencesText(kind, label.name, from, label.track)],
      `Line ${label.line}${tracks.length ? ` · played by ${tracksText(tracks)}` : !label.included ? ` · not in the code ${focus?.name ?? 'shown'} runs` : ''}`,
      'Click to show it in the code',
    ].join('\n');
  };

  function renderRow(row: Row, index: number) {
    const common = {
      'data-row': row.key, tabIndex: index === activeIndex ? 0 : -1, type: 'button' as const,
      style: { top: index * ROW, height: ROW } as CSSProperties, onFocus: () => setActive(row.key),
    };
    if (row.type === 'line') {
      return <button key={row.key} {...common} className={styles.row} data-line title={`Go to line ${row.line} in the code (Enter)`} onClick={() => go(row, true)}>
        <span className={styles.mark}><RowIcon name="line" className={styles.icon} /></span><span className={styles.goLine}>Go to line {row.line}</span></button>;
    }
    const { label, kind, start, starts, match } = row;
    return <button key={row.key} {...common} className={styles.row} data-kind={kind} data-start={start || undefined} data-starts={!start && starts.length ? '' : undefined}
      data-current={label === current || undefined} data-elsewhere={!label.included || undefined} data-symbol={label.symbol}
      title={hintOf(row)} onClick={() => go(row, true)}>
      <span className={styles.mark}><RowIcon name={start ? 'start' : starts.length ? 'starts' : kind} className={styles.icon} /></span>
      <span className={styles.name}>{prefixed(label.name)}</span>
      {match && <small className={styles.match}>{match}</small>}
    </button>;
  }

  const focusIsEntry = !focus || focus === entry;
  const empty = words ? 'No matching labels. Try another search.' : 'No labels';
  return <StartContext.Provider value={startContext}>
    <nav ref={root} className={styles.navigator} aria-label="Sequence navigator">
      {/* Start label, plus the label the editor plays from when the user picked another one in the entire file */}
      <section className={styles.card} aria-label="This sound">
        <div className={styles.start}>{props.startsAt}</div>
        {focus && !focusIsEntry && <div className={styles.playsFrom}>
          <button type="button" className={styles.playsFromLabel} title={`The editor shows and plays what runs from ${focus.symbol} (line ${focus.line}): click to show it in the code`}
            onClick={() => props.onLabel(focus, true)}>
            <SmallPlayIcon /><span>Plays from</span><b>{focus.name}</b></button>
          {entry && <button type="button" className={styles.back} aria-label={`Play from ${entry.name} again`} title={`Restart from ${entry.name}`}
            onClick={props.onRestart}>
            <RestartIcon /></button>}
        </div>}
      </section>
      <label className={styles.filter}>
        <SearchIcon />
        <input ref={filter} type="search" aria-label="Find sequence label" value={query} spellCheck={false} placeholder="Filter labels…"
          title={`Finds labels by name${soundsAt.size ? ', and where sounds of the file start by their names' : ''}; a line number, and Enter goes to that line`}
          onChange={event => { setQuery(event.target.value); if (scroller.current) scroller.current.scrollTop = 0; setActive(null); }}
          onKeyDown={event => {
            if (event.key === 'ArrowDown') { event.preventDefault(); moveTo(0, true); }
            else if (event.key === 'Enter') { const row = rows[0]; if (row) { event.preventDefault(); go(row, true); } }
            else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); escape(); }
          }} />
      </label>
      <div className={styles.heading} role="heading" aria-level={3}>
        <span>Labels</span><small>{words ? `${found.toLocaleString('en-US')} of ${listed.length.toLocaleString('en-US')}` : listed.length.toLocaleString('en-US')}</small></div>
      <div className={styles.list} ref={scroller} role="group" aria-label="Sequence outline" data-nav-list onKeyDown={onListKey}
        onScroll={event => { const top = event.currentTarget.scrollTop; setView(old => old.top === top ? old : { ...old, top }); }}
        onPointerEnter={() => { busy.current = true; }} onPointerLeave={() => { busy.current = false; }}
        onFocus={() => { busy.current = true; }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) busy.current = false; }}>
        <div className={styles.rows} style={{ height: rows.length * ROW }}>{rows.slice(first, last).map((row, i) => renderRow(row, first + i))}</div>
        {!rows.length && <p className={styles.empty}>{empty}</p>}
      </div>
    </nav>
  </StartContext.Provider>;
});

/** The "Starts at" picker in the navigator's card: the sound's start label once the draft is applied.

    In a file shared with other sounds, labels where sounds start are listed first with their names. */
export function StartsAt({ value, labels, missing, warn, busy, followed, selectRef, onChange }: {
  value: string; labels: string[];
  /** missing: value isn't a label in the MML. warn: show it (not while a check runs). */
  missing: boolean; warn: boolean;
  busy: boolean; followed: number; selectRef?: Ref<HTMLSelectElement>; onChange(name: string): void;
}) {
  const context = useContext(StartContext);
  const soundsAt = context?.soundsAt;
  const shared = Boolean(soundsAt?.size);
  const sounds = (name: string) => name === value && context ? [context.soundName, ...soundsAt?.get(name) ?? []] : soundsAt?.get(name) ?? [];
  const option = (name: string) => {
    const list = sounds(name);
    return <option key={name} value={name}>{list.length ? `${name} · ${list.slice(0, 2).join(', ')}${list.length > 2 ? ` +${list.length - 2}` : ''}` : name}</option>;
  };
  const starts = shared ? labels.filter(name => sounds(name).length) : [];
  const rest = shared ? labels.filter(name => !sounds(name).length) : labels;
  // key={followed} remounts to flash when a rename in the text was followed.
  return <label key={followed} className={styles.startsAt} data-missing={warn || undefined} data-followed={followed > 0 || undefined} data-busy={busy || undefined}
    data-single={labels.length <= 1 && !missing || undefined}
    title={warn ? `${value} isn't a label of the MML any more: pick the label the sound starts at`
      : `The label the sound starts at, once applied${labels.length > 1 ? ': pick another to start there' : ''}. Renaming it in the MML takes it along`}>
    <span className={styles.startsCaption}>Starts at</span>
    <span className={styles.picker}>
      <span className={styles.pickerValue}>{value || 'No label'}</span>
      {warn && <span className={styles.missingTag}>missing</span>}
      <SmallChevronDownIcon className={styles.pickerChevron} />
      <select ref={selectRef} value={value} disabled={busy} onChange={event => onChange(event.target.value)} aria-label="Starts at">
        {missing && <option value={value} disabled>{value} · missing</option>}
        {shared ? <>
          {starts.length > 0 && <optgroup label="Sound start labels">{starts.map(option)}</optgroup>}
          {rest.length > 0 && <optgroup label="Other labels">{rest.map(option)}</optgroup>}
        </> : labels.map(option)}
      </select>
    </span>
  </label>;
}

/** Shimmering navigator while the sequence opens, or the error if it can't. */
export function NavigatorPlaceholder({ error }: { error?: string }) {
  return <div className={styles.placeholder} role="status" aria-label={error ? undefined : 'Loading…'}>
    {error ? <p className={styles.empty}>{error}</p> : <>
      <div className={styles.placeholderCard}><span style={{ width: '62%' }} /><span style={{ width: '44%' }} /></div>
      {[38, 72, 54, 80, 64, 70, 58].map((width, i) => <span key={i} style={{ width: `${width}%` }} />)}
    </>}
  </div>;
}
