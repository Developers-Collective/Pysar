import type { ReactNode } from 'react';
import { commonPrefix } from './scoreDrawing';
import type { ScoreMark, ScoreModel } from './scoreModel';
import styles from './Score.module.css';

/** The flags in view, each with its width up to the next and its name minus the shared prefix. */
export function flagsOf(model: ScoreModel, left: number, zoom: number, width: number): { mark: ScoreMark; room: number; name: string }[] {
  const shown = flagMarks(model, left, zoom, width);
  const prefix = commonPrefix(shown.filter(mark => mark.kind === 'label').map(mark => mark.name!));
  const loopX = model.loop ? (model.loop.start - left) * zoom : null;
  return shown.map((mark, index) => {
    const x = Math.max(0, (mark.at - left) * zoom);
    const next = [shown[index + 1] ? (shown[index + 1]!.at - left) * zoom : width, ...(loopX !== null && loopX > x ? [loopX] : [])];
    const name = mark.name && mark.name.length > prefix.length + 1 ? mark.name.slice(prefix.length) : mark.name ?? '';
    return { mark, room: Math.max(24, Math.min(...next) - x - 4), name };
  });
}
function flagMarks(model: ScoreModel, left: number, zoom: number, width: number): ScoreMark[] {
  const marks = [...model.flags];
  const tempo = model.score.tempo;
  if (tempo.length > 1) for (const change of tempo.slice(1)) marks.push({ at: change.at, tick: change.tick, line: lineOfTempo(model, change.tick), track: 0, kind: 'tempo', name: String(Math.round(change.bpm)) });
  marks.sort((a, b) => a.at - b.at);
  // Skip flags that would overlap the previous one or the loop's flag.
  const shown: ScoreMark[] = [];
  let last = -Infinity;
  const loopX = model.loop ? (model.loop.start - left) * zoom : null;
  // The last label left of the view sticks to the edge, like a section name.
  const before = marks.filter(mark => mark.kind === 'label' && mark.at < left).at(-1);
  for (const mark of marks) {
    const x = (mark.at - left) * zoom;
    if ((x < 0 && mark !== before) || x > width) continue;
    if (x - last < 9 || (loopX !== null && x >= loopX - 6 && x < loopX + 50)) continue;
    shown.push(mark); last = x;
  }
  return shown;
}
function lineOfTempo(model: ScoreModel, tick: number) {
  return model.score.marks.find(mark => mark.kind === 'tempo' && Math.abs(mark.tick - tick) < 1)?.line ?? 0;
}

export function Flag({ x, room, kind, title, onClick, children }: { x: number; room?: number; kind: string; title: string; onClick(): void; children: ReactNode }) {
  return <button type="button" className={styles.flag} data-kind={kind} title={title} onClick={onClick}
    data-compact={room !== undefined && room < 46 || undefined}
    style={{ transform: `translateX(${Math.round(x)}px)`, ...(room !== undefined ? { maxWidth: Math.min(180, room) } : {}) }}>{children}</button>;
}
