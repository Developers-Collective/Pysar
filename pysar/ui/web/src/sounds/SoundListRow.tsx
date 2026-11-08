import type { PointerEvent as ReactPointerEvent } from "react";
import type { SoundRow, SoundStateName } from "../../shared/archives";
import { PlaybackIcon, SmallChevronRightIcon } from "../icons";
import styles from "./SoundList.module.css";
import { SoundStateIcons, TrackCount } from "./soundStates";

export const ROW_HEIGHT = 30;
// The same on every console.
const typeLabels: Record<string, string> = { SEQ: "SEQ", WAVE: "WAVE", STRM: "STREAM" };
export const hasDetails = (sound: SoundRow | null | undefined) => ["SEQ", "STRM", "WAVE"].includes(sound?.sound_type ?? "");
const typeDescriptions: Record<string, string> = { SEQ: "Sequence", WAVE: "Wave", STRM: "Stream" };

interface SoundListRowProps {
  index: number;
  id: string;
  /** undefined while its page loads */
  row: SoundRow | undefined;
  types: number;
  /** Show the Tracks column (Settings.tracksColumn) */
  tracksColumn: boolean;
  /** Playing or loading */
  playing: boolean;
  /** The sound is empty (SoundRow.empty) and can't be played from the list */
  silent: boolean;
  focused: boolean;
  picked: boolean;
  /** Key of the highlight pulse after a jump to this row, else null */
  pulse: number | null;
  onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onClick(): void;
  onDoubleClick(): void;
  onPlay(row: SoundRow): void;
  onDetails(row: SoundRow): void;
  onPickState(row: SoundRow, state: SoundStateName): void;
}

export function SoundListRow({ index, id, row, types, tracksColumn, playing, silent, focused, picked, pulse, onPointerDown, onClick, onDoubleClick, onPlay,
  onDetails, onPickState }: SoundListRowProps) {
  return (
    <div
      id={id} className={`${styles.row} ${styles.sound}`} role="row"
      data-sound-index={index} data-empty={silent || undefined} data-cursor={focused || undefined}
      aria-rowindex={index + 2} aria-selected={picked} aria-busy={!row}
      style={{ top: index * ROW_HEIGHT }} onPointerDown={onPointerDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div role="gridcell" className={styles.playCell}>
        {row && <button type="button" className={styles.play} data-playing={playing} disabled={silent}
          aria-label={`${playing ? "Pause" : "Play"} ${row.name}`} title={silent ? row.empty! : `${playing ? "Pause" : "Play"} (Space)`} tabIndex={focused ? 0 : -1}
          onDoubleClick={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); onPlay(row); }}>
          <PlaybackIcon pause={playing} />
        </button>}
      </div>
      <div role="gridcell" className={styles.number}>{row?.sound_id ?? ""}</div>
      <div role="gridcell" className={styles.name} aria-label={row?.name}>
        {row ? <><span className={styles.nameText}><span className={styles.soundName} title={row.source_name ?? row.name}>{row.name}</span>
          {row.game_name && <span className={styles.gameName}>{row.game_name}</span>}
          <SoundStateIcons row={row} className={styles.states} types={types} focusable={focused}
            onPick={state => onPickState(row, state)} /></span>
          {hasDetails(row) && <button type="button" className={styles.details} aria-label={`Details for ${row.name}`} title="Open sound details"
            aria-controls="inspector-sidebar" tabIndex={focused ? 0 : -1}
            onDoubleClick={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); onDetails(row); }}>
            <span>Details</span><SmallChevronRightIcon />
          </button>}</> : <span className={styles.placeholder} aria-label="Loading sound" />}
      </div>
      {tracksColumn && <div role="gridcell">{row && <TrackCount row={row} className={styles.tracks} />}</div>}
      <div role="gridcell"><span className={styles.kind} data-type={row?.sound_type} title={row ? typeDescriptions[row.sound_type] : undefined}>{row ? typeLabels[row.sound_type] ?? row.sound_type : ""}</span></div>
      {pulse !== null && <span key={pulse} className={styles.pulse} aria-hidden="true" />}
    </div>
  );
}
