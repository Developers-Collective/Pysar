import type { CSSProperties } from 'react';
import { plural } from '../../common';
import { SmallChevronRightIcon, ToCodeIcon } from '../../icons';
import { storedAs } from '../navigatorModel';
import { trackChannels } from '../trackColors';
import { keysHeight, type Row } from './scoreDrawing';
import { isBlackKey, keyName } from './scoreModel';
import styles from './Score.module.css';

/** A lane's header: track, instrument and mixer, plus the keys of an open lane. */
export function LaneHeader({ row, narrow, muted, soloed, onExpand, onMute, onSolo, led, onKey, onCode }: {
  row: Row; narrow: boolean; muted: boolean; soloed: boolean; onExpand(): void; onMute(): void; onSolo(): void;
  led(element: HTMLSpanElement | null): void; onKey(key: number): void;
  /** Shows where the track starts in the code. Editor only. */
  onCode?(): void;
}) {
  const { track } = row;
  // When the bank stores a different kind than it plays as, say so: "Wave 12 · stored as a key split".
  const programs = track.programs.map(each => `Program ${each.program}${each.bank ? ` of ${each.bank}` : ', without a bank'}${each.label ? `: ${each.label}` : ''}`
    + (each.label && each.stored ? ` · ${storedAs(each.stored)}` : ''));
  const hint = [`Track ${track.track}: ${plural(track.notes.length, 'note')}${track.notes.length ? `, ${keyName(track.low)} to ${keyName(track.high)}` : ''}`, ...programs.slice(0, 8),
    row.expanded ? 'Click to close its piano roll' : 'Click to open it as a piano roll'].join('\n');
  const keys = row.track.high - row.track.low + 1, keyHeight = keysHeight(row) / keys;
  return <div className={styles.header} data-expanded={row.expanded || undefined} data-muted={muted || undefined} data-odd={row.index % 2 || undefined}
    style={{ top: row.top, height: row.height, '--track': trackChannels(track.track) } as CSSProperties}>
    <button type="button" className={styles.name} data-score-expand={track.track} aria-expanded={row.expanded} title={hint} onClick={onExpand}>
      <span className={styles.swatch} />
      <span className={styles.led} ref={led} />
      <span className={styles.number}>{track.track}</span>
      {!narrow && <span className={styles.instrument}>{track.instrument}</span>}
      <SmallChevronRightIcon className={styles.chevron} />
    </button>
    {row.expanded && !narrow && <span className={styles.facts}>
      <span>{plural(track.notes.length, 'note')}</span>
      {track.notes.length > 0 && <span>{keyName(track.low)}–{keyName(track.high)}</span>}
      {track.programs.slice(0, 2).map(each => <span key={`${each.bank}/${each.program}`} title={each.bank ?? 'No bank'}>prg {each.program}</span>)}
    </span>}
    <span className={styles.mixer} data-active={muted || soloed || undefined}>
      {onCode && <button type="button" className={styles.toCode} aria-label={`Show track ${track.track} in the code`}
        title={`Show track ${track.track} in code`} onClick={onCode}>
        <ToCodeIcon /></button>}
      <button type="button" aria-pressed={muted} title={muted ? `Hear track ${track.track} again` : `Mute track ${track.track}`} onClick={onMute}>M</button>
      <button type="button" aria-pressed={soloed} title={soloed ? 'Hear all tracks again' : `Hear track ${track.track} alone`} onClick={onSolo}>S</button>
    </span>
    {row.expanded && <div className={styles.keys} aria-label={`Keys of track ${track.track}`} style={row.strip ? { bottom: row.strip } : undefined}>
      {Array.from({ length: keys }, (_, i) => track.high - i).map(key => <button type="button" key={key} tabIndex={-1} className={styles.key}
        data-black={isBlackKey(key) || undefined} data-c={key % 12 === 0 || undefined} title={`${keyName(key)}: play it with the track's instrument`}
        style={{ top: (track.high - key) * keyHeight, height: keyHeight }} onPointerDown={event => { event.preventDefault(); onKey(key); }}>
        {key % 12 === 0 && keyHeight * 12 >= 30 && (track.high - key) * keyHeight > 24 && <span>{keyName(key)}</span>}
      </button>)}
    </div>}
    {row.expanded && row.strip && <span className={styles.velocities} style={{ height: row.strip }} title="Velocities: drag a bar up or down (with notes picked, they all go along)">Velocity</span>}
  </div>;
}
