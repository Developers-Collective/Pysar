import { useCallback, useEffect, useRef } from 'react';
import type { KeyboardBank } from '../../../shared/sequences';
import { KeyboardPlayer } from '../KeyboardPlayer';
import { Auditions, transportMoved, type AuditionClock, type TransportMark } from './audition';

// Auditions score notes through the keyboard path, using each track's starting bank and program.
// Timing rules live in audition.ts. The primary button is watched on the window in the capture
// phase so a note stays held until release. Esc and any transport change stop auditions.
// Switching sound or label, closing the editor and window blur stop them too.

const clock: AuditionClock = {
  now: () => performance.now(),
  later: (run, milliseconds) => window.setTimeout(run, milliseconds),
  cancel: timer => window.clearTimeout(timer as number),
};

export function useAudition(documentId: string, soundId: number, focusLabel: string, revision: number, report: (error: string) => void) {
  const bank = useRef<KeyboardBank | null>(null);
  const banked = useRef('');
  const auditions = useRef<Auditions | null>(null);
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    let active = true;
    // After an edit the previous bank keeps playing until the new one loads.
    const shown = `${documentId}\n${soundId}\n${focusLabel}`;
    if (banked.current !== shown) { banked.current = shown; bank.current = null; }
    const timer = window.setTimeout(() => {
      void window.desktop.sequenceKeyboard(documentId, soundId, { focusLabel }).then(result => {
        if (!active || !result || 'error' in result) return;
        bank.current = result;
      }).catch(() => {});
    }, 120);
    return () => { active = false; window.clearTimeout(timer); };
  }, [documentId, soundId, focusLabel, revision]);
  useEffect(() => {
    const player = new KeyboardPlayer(
      (voice, key, velocity) => {
        const found = bank.current;
        if (!found) return Promise.resolve(null);
        const voiceTrack = Number(voice.split(':')[1]);
        const track = found.tracks.find(each => each.track === voiceTrack);
        return window.desktop.pressKeyboardNote(documentId, found.soundId, { voice, bank: track?.bank ?? found.bank, program: track?.program ?? found.defaultProgram, key, velocity });
      },
      voice => window.desktop.releaseKeyboardNote(voice), error => reportRef.current(error),
      voice => window.desktop.stopKeyboardNote(voice));
    const playing = new Auditions(player, clock);
    auditions.current = playing;
    const stop = () => playing.stopAll();
    const down = (event: PointerEvent) => { if (event.button === 0) playing.buttonDown(); };
    const up = (event: PointerEvent) => { if (!(event.buttons & 1)) playing.buttonUp(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') playing.stopAll(); };
    const hidden = () => { if (document.hidden) playing.stopAll(); };
    // Last transport state, to tell a new play from its follow-up states.
    let before: TransportMark | null = null;
    const offTransport = window.desktop.onPlaybackState(state => {
      if (transportMoved(before, state)) playing.stopAll();
      before = { revision: state.revision, status: state.status };
    });
    void window.desktop.getPlaybackState().then(state => {
      if (state && !before) before = { revision: state.revision, status: state.status };
    }).catch(() => {});
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', hidden);
      offTransport();
      if (auditions.current === playing) auditions.current = null;
      playing.stopAll();
      player.dispose();
    };
  }, [documentId, soundId, focusLabel]);
  return useCallback((track: number, key: number, velocity: number, seconds: number) => {
    if (bank.current) auditions.current?.play(track, key, velocity, seconds);
  }, []);
}
