import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { PreviewNoteTrack } from '../../shared/playback';
import { hasKey, keyGradient, keyTracks, trackColor } from './trackColors';
import type { KeyboardBank } from '../../shared/sequences';
import type { SoundPlayer } from '../sounds/SoundPlayer';
import { KeyboardPlayer } from './KeyboardPlayer';
import { useMidiKeys } from '../playing/playingInput';
import styles from './SequenceEditor.module.css';

const noTracks: readonly PreviewNoteTrack[] = [];
const keys = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash'];
const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const noteName = (note: number) => `${names[note % 12]}${Math.floor(note / 12) - 1}`;
export interface KeyboardPreferences { keyCount: number; live: boolean; octave: number }
export function SequenceKeyboard({ documentId, soundId, focusLabel, revision, transport, preferences }: {
  documentId: string; soundId: number; focusLabel: string; revision: number; transport: SoundPlayer; preferences: KeyboardPreferences;
}) {
  const [keyCount, setKeyCount] = useState(preferences.keyCount), [live, setLive] = useState(preferences.live);
  const liveKeys = useSyncExternalStore(transport.subscribe, () => {
    const state = transport.getSnapshot();
    return live && state.documentId === documentId && state.sound?.sound_id === soundId ? state.notes : '';
  });
  const liveTracks = useSyncExternalStore(transport.subscribe, () => {
    const state = transport.getSnapshot();
    return live && state.documentId === documentId && state.sound?.sound_id === soundId ? state.noteTracks : noTracks;
  });
  const [seenTracks, setSeenTracks] = useState<number[]>([]);
  useEffect(() => { setSeenTracks([]); }, [documentId, soundId, focusLabel]);
  useEffect(() => {
    setSeenTracks(seen => liveTracks.some(({ track }) => !seen.includes(track))
      ? [...new Set([...seen, ...liveTracks.map(({ track }) => track)])].sort((a, b) => a - b) : seen);
  }, [liveTracks]);
  const illuminated = (note: number) => hasKey(liveKeys, note);
  const scroll = useRef<HTMLDivElement>(null);
  const [bank, setBank] = useState<KeyboardBank | null>(null);
  // Index of the sound's bank that plays.
  const [bankIndex, setBankIndex] = useState(0);
  const [program, setProgram] = useState(0), [octave, setOctave] = useState(preferences.octave), [velocity, setVelocity] = useState(96);
  const [held, setHeld] = useState<Record<string, number>>({}), [error, setError] = useState('');
  const player = useRef<KeyboardPlayer | null>(null), root = useRef<HTMLDivElement>(null);
  // MIDI devices play the picked program from the host
  const midiKeys = useMidiKeys(bank ? { archiveId: documentId, soundId: bank.soundId, bank: bankIndex, program } : null);
  // The sound the bank is for. An edit of the archive asks again but keeps the bank meanwhile and the
  // picked one after, so held keys and MIDI notes go on.
  const shownFor = useRef<string | null>(null);
  const picked = useRef({ bankIndex, program });
  picked.current = { bankIndex, program };
  useEffect(() => {
    const showing = JSON.stringify([documentId, soundId, focusLabel]);
    const again = shownFor.current === showing;
    shownFor.current = showing;
    let active = true; if (!again) setBank(null); setError('');
    const timer = setTimeout(() => { void window.desktop.sequenceKeyboard(documentId, soundId, { focusLabel }).then(result => {
      if (!active) return;
      if (result && 'banks' in result) {
        const kept = again ? result.banks.find(item => item.index === picked.current.bankIndex) : undefined;
        setBank(result);
        if (kept) setProgram(kept.programs.includes(picked.current.program) ? picked.current.program : kept.programs[0] ?? 0);
        else { setBankIndex(result.bank); setProgram(result.defaultProgram); }
        // Open the audio output now so the first key sounds without delay.
        void window.desktop.preparePlayback(documentId).catch(() => {});
      } else setError(result && 'error' in result ? result.error : 'Bank unavailable.');
    }).catch(reason => { if (active) setError(String(reason)); }); }, 80);
    return () => { active = false; clearTimeout(timer); };
  }, [documentId, soundId, focusLabel, revision]);
  useEffect(() => {
    if (!bank) return;
    const output = new KeyboardPlayer(
      (voice, key, velocity) => window.desktop.pressKeyboardNote(documentId, bank.soundId, { voice, bank: bankIndex, program, key, velocity }),
      voice => window.desktop.releaseKeyboardNote(voice), setError);
    player.current = output; setHeld({});
    const off = () => { output.allOff(); setHeld({}); };
    window.addEventListener('blur', off); document.addEventListener('visibilitychange', off);
    return () => { window.removeEventListener('blur', off); document.removeEventListener('visibilitychange', off); output.dispose(); player.current = null; };
  }, [bank, documentId, bankIndex, program]);
  const programs = bank?.banks.find(item => item.index === bankIndex)?.programs ?? [];
  // Tracks that start with a program, listed next to it.
  const tracksOf = (id: number) => bank?.tracks.filter(track => track.bank === bankIndex && track.program === id).map(track => track.track) ?? [];
  useEffect(() => { player.current?.allOff(); setHeld({}); }, [octave]);
  function press(id: string, note: number) {
    if (!bank || held[id] !== undefined) return;
    setHeld(current => ({ ...current, [id]: note })); setError(''); void player.current?.press(id, note, velocity);
  }
  function release(id: string) { player.current?.release(id); setHeld(current => { const next = { ...current }; delete next[id]; return next; }); }
  useEffect(() => {
    const up = (event: KeyboardEvent) => {
      if (keys.includes(event.code)) release(event.code);
      // macOS sends no keyup for keys released while ⌘ is down. Release them all with ⌘.
      else if (event.key === 'Meta') for (const code of keys) release(code);
    };
    window.addEventListener('keyup', up); return () => window.removeEventListener('keyup', up);
  }, []);
  /** Releases a key when the pointer slides off it. The pressed key holds pointer capture. */
  function leave(event: ReactPointerEvent<HTMLButtonElement>) {
    const id = `pointer-${event.pointerId}`;
    if (held[id] === undefined) return;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-note]');
    if (under !== event.currentTarget) release(id);
  }
  const base = (octave + 1) * 12;
  const start = keyCount === 128 ? 0 : keyCount === 88 ? 21 : Math.max(0, Math.min(128 - keyCount, base - 24));
  const notes = Array.from({ length: keyCount }, (_, i) => start + i);
  const outsideRange = liveKeys && Array.from({ length: 128 }, (_, i) => i).some(note => illuminated(note) && (note < start || note >= start + keyCount));
  useEffect(() => {
    const container = scroll.current;
    const key = container?.querySelector<HTMLElement>('[data-live="true"]');
    if (!key || !container) return;
    const center = key.offsetLeft + key.offsetWidth / 2;
    if (center < container.scrollLeft + 12 || center > container.scrollLeft + container.clientWidth - 12) {
      container.scrollLeft = center - container.clientWidth / 2;
    }
  }, [liveKeys, keyCount, start]);
  useEffect(() => {
    const container = scroll.current, key = container?.querySelector<HTMLElement>(`[data-note="${base}"]`);
    if (container && key) container.scrollLeft = key.offsetLeft - container.clientWidth / 2;
  }, [keyCount, base]);
  let whiteCount = 0;
  const positions = notes.map(note => { const black = [1, 3, 6, 8, 10].includes(note % 12); return { note, black, index: black ? whiteCount - .32 : whiteCount++ }; });
  return <div ref={root} className={styles.keyboard} role="group" aria-label="Sequence keyboard" tabIndex={0}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) { player.current?.allOff(); setHeld({}); } }}
    onKeyDown={event => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      const offset = keys.indexOf(event.code);
      if (offset >= 0 && base + offset <= 127) { event.preventDefault(); if (!event.repeat) press(event.code, base + offset); }
      if (event.key === 'Escape') { player.current?.allOff(); setHeld({}); }
    }}>
    <div className={styles.keyboardControls}>
      {bank && bank.banks.length > 1 && <label>Bank <select aria-label="Keyboard bank" value={bankIndex} onChange={event => {
        const index = Number(event.target.value);
        setBankIndex(index); setProgram(bank.banks.find(item => item.index === index)?.programs[0] ?? 0);
      }}>{bank.banks.map(item => <option value={item.index} key={item.index}>{item.name}</option>)}</select></label>}
      <label title={bank?.banks.find(item => item.index === bankIndex)?.name}>Instrument <select aria-label="Keyboard instrument" value={program} disabled={!bank} onChange={event => setProgram(Number(event.target.value))}>
        {(programs.length ? programs : [program]).map(id => { const tracks = tracksOf(id); return <option value={id} key={id}>
          Program {id}{tracks.length ? ` · ${tracks.length === 1 ? 'track' : 'tracks'} ${tracks.join(', ')}` : ''}</option>; })}</select></label>
      <label>Octave <input aria-label="Keyboard octave" type="number" min={-1} max={9} value={octave} onChange={event => { const value = Math.max(-1, Math.min(9, Number(event.target.value))); preferences.octave = value; setOctave(value); }} /></label>
      <label>Velocity <input aria-label="Keyboard velocity" type="range" min={1} max={127} value={velocity} onChange={event => setVelocity(Number(event.target.value))} /><span>{velocity}</span></label>
      <label>Range <select aria-label="Keyboard range" value={keyCount} onChange={event => { const value = Number(event.target.value); preferences.keyCount = value; setKeyCount(value); }}>
        <option value={61}>61 keys</option><option value={88}>88 keys</option><option value={128}>All 128 keys</option>
      </select></label>
      <label className={styles.liveKeys}>
        <input type="checkbox" checked={live} onChange={event => { preferences.live = event.target.checked; setLive(event.target.checked); }} />Live keys
      </label>
      <span className={styles.keyboardBank} title={bank?.banks.find(item => item.index === bankIndex)?.name}>{bank?.banks.find(item => item.index === bankIndex)?.name ?? (error ? 'Bank unavailable' : 'Loading…')}</span>
      <button onClick={() => { player.current?.allOff(); setHeld({}); void window.desktop.releaseKeyboardNotes().catch(() => {}); }}>Release all notes</button>
    </div>
    {live && <div className={styles.trackLegend} role="group" aria-label="Live sequence tracks">
      <span>Tracks</span>{seenTracks.length ? seenTracks.map(track => <span key={track} className={styles.trackChip}
        data-track={track} data-active={liveTracks.some(item => item.track === track)} style={{ '--track-color': trackColor(track) } as CSSProperties}
        title={`NW4R track ${track} · Keys split into colors when tracks share a note`}><i aria-hidden="true" />{track}</span>) : null}
    </div>}
    {outsideRange && <button className={styles.rangeHint} onClick={() => { preferences.keyCount = 128; setKeyCount(128); }}>Notes outside range. Show all keys</button>}
    <div className={styles.pianoScroll} ref={scroll}><div className={styles.piano} style={{ minWidth: whiteCount * 22 }}>
      {positions.map(({ note, black, index }) => { const tracks = keyTracks(liveTracks, note); return <button key={note} className={black ? styles.blackKey : styles.whiteKey} title={`${noteName(note)}${tracks.length ? ` · Tracks ${tracks.join(", ")}` : ""}`} data-tracks={tracks.join(",")} data-note={note} data-live={illuminated(note)} aria-label={`Play ${noteName(note)}`} aria-pressed={Object.values(held).includes(note) || midiKeys.has(note)} disabled={!bank}
        style={{ left: `${index / whiteCount * 100}%`, width: `${(black ? .64 : 1) / whiteCount * 100}%`, '--live-fill': keyGradient(tracks) } as CSSProperties}
        onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); root.current?.focus(); event.currentTarget.setPointerCapture(event.pointerId); press(`pointer-${event.pointerId}`, note); }}
        onPointerUp={event => { release(`pointer-${event.pointerId}`); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
        onPointerMove={leave} onPointerLeave={event => release(`pointer-${event.pointerId}`)}
        onPointerCancel={event => release(`pointer-${event.pointerId}`)} onLostPointerCapture={event => release(`pointer-${event.pointerId}`)}
        onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); if (!event.repeat) press(`key-${note}`, note); } }}
        onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') release(`key-${note}`); }}>
        <span>{noteName(note)}</span>{!black && <small>{keys[note - base]?.replace('Key', '').replace('Comma', ',').replace('Period', '.').replace('Slash', '/')}</small>}
      </button>; })}
    </div></div>
    {error && <p className={styles.keyboardError} role="alert">{error}</p>}
  </div>;
}
