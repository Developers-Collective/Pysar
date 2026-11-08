import { useEffect, useRef } from 'react';
import type { SoundPlayer } from '../../sounds/SoundPlayer';
import { visibleNotes, type ScoreModel } from './scoreModel';

// Reports which score lines are sounding and on which tracks while this sound plays. Feeds the
// code's highlights and Follow even when the score is hidden. Throttled to EVERY_MS with a trailing
// call so the last change isn't lost. Reports an empty map when playback stops.

const EVERY_MS = 70;

export function useSoundingLines(player: SoundPlayer, documentId: string, soundId: number, model: ScoreModel | null,
  report: (lines: Map<number, number[]>) => void) {
  const reportRef = useRef(report);
  reportRef.current = report;
  useEffect(() => {
    let last = '', at = 0, timer = 0;
    const update = () => {
      const snapshot = player.getSnapshot();
      const playing = snapshot.documentId === documentId && snapshot.sound?.sound_id === soundId && snapshot.status === 'playing';
      const lines = new Map<number, number[]>();
      if (model && playing) {
        const position = snapshot.position;
        for (const track of model.tracks) for (const index of visibleNotes(model, track, position, position)) {
          const note = model.score.notes[index]!;
          if (note.at > position || note.end <= position) continue;
          const tracks = lines.get(note.line);
          if (!tracks) lines.set(note.line, [note.track]); else if (!tracks.includes(note.track)) tracks.push(note.track);
        }
      }
      const key = [...lines].map(([line, tracks]) => `${line}:${tracks.join('.')}`).join();
      if (key === last) return;
      const now = performance.now();
      if (key && now - at < EVERY_MS) {
        if (!timer) timer = window.setTimeout(() => { timer = 0; update(); }, EVERY_MS - (now - at));
        return;
      }
      last = key; at = now;
      reportRef.current(lines);
    };
    update();
    const off = player.subscribe(update);
    return () => { off(); window.clearTimeout(timer); if (last) reportRef.current(new Map()); };
  }, [player, documentId, soundId, model]);
}
