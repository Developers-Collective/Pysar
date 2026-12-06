import type { PointerEvent as ReactPointerEvent } from "react";
import type { SoundRow, SoundStateName } from "../../../shared/archives";
import { PlaybackIcon, SmallChevronRightIcon } from "../../ui/icons";
import { playLabel } from "../details/detailsWords";
import { isAdded } from "../soundActions/soundActionsHost";
import type { Renaming, SoundNameEditor } from "../soundActions/soundActionTypes";
import { ROW_HEIGHT } from "./listViewModel";
import { ADDED_TITLE, detailsLabel, detailsTitle, playTitle } from "./listWords";
import { NameField } from "./NameField";
import styles from "./SoundList.module.css";
import { SoundStateIcons, TrackCount } from "./soundStates";

/** Whether Details can show the sound: sequences, streams and waves can. */
export const hasDetails = (sound: SoundRow | null | undefined) =>
  ["SEQ", "STRM", "WAVE"].includes(sound?.sound_type ?? "");

// The Type column's labels and tooltips. They're the same on every console.
const typeLabels: Record<string, string> = { SEQ: "SEQ", WAVE: "WAVE", STRM: "STREAM" };
const typeDescriptions: Record<string, string> = { SEQ: "Sequence", WAVE: "Wave", STRM: "Stream" };

// A stream sound that plays an AAC file reads AAC, in the stream color.
const typeLabel = (row: SoundRow) => row.stream_format ?? typeLabels[row.sound_type] ?? row.sound_type;
const typeTitle = (row: SoundRow) =>
  row.stream_format === "AAC" ? "Stream of AAC audio" : typeDescriptions[row.sound_type];

interface RowNameProps {
  /** undefined while the row's page loads. */
  row: SoundRow | undefined;
  types: number;
  focused: boolean;
  renaming: Renaming | null;
  editName?: SoundNameEditor;
  onPickState(row: SoundRow, state: SoundStateName): void;
  onDetails(row: SoundRow): void;
}

function RowName({ row, types, focused, renaming, editName, onPickState, onDetails }: RowNameProps) {
  if (!row) {
    return <span className={styles.placeholder} aria-label="Loading sound" />;
  }

  if (renaming && editName) {
    return <NameField className={styles.nameField} renaming={renaming} edit={editName} />;
  }

  return (
    <>
      <span className={styles.nameText}>
        <span className={styles.soundName} title={row.source_name ?? row.name}>
          {row.name}
        </span>
        {row.game_name && <span className={styles.gameName}>{row.game_name}</span>}
        {isAdded(row) && (
          <span className={styles.added} title={ADDED_TITLE} aria-label="Added">
            A
          </span>
        )}
        <SoundStateIcons
          row={row}
          className={styles.states}
          types={types}
          focusable={focused}
          onPick={state => onPickState(row, state)}
        />
      </span>
      {hasDetails(row) && (
        <button
          type="button"
          className={styles.detailsButton}
          tabIndex={-1}
          aria-label={detailsLabel(row.name)}
          title={detailsTitle()}
          onPointerDown={event => event.stopPropagation()}
          onDoubleClick={event => event.stopPropagation()}
          onClick={event => {
            event.stopPropagation();
            onDetails(row);
          }}
        >
          Details
          <SmallChevronRightIcon aria-hidden="true" />
        </button>
      )}
    </>
  );
}

interface SoundListRowProps {
  index: number;
  id: string;

  /** undefined while the row's page loads. */
  row: SoundRow | undefined;
  types: number;

  /** Whether to show the Tracks column. */
  tracksColumn: boolean;

  /** Whether the sound is playing or loading. */
  playing: boolean;

  /** Whether the sound is empty and cannot be played from the list. */
  silent: boolean;
  focused: boolean;
  picked: boolean;

  /**
   * A key that restarts the highlight pulse after a jump to this row. null
   * when the row doesn't pulse.
   */
  pulse: number | null;
  onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onClick(): void;
  onDoubleClick(): void;
  onPlay(row: SoundRow): void;
  onPickState(row: SoundRow, state: SoundStateName): void;

  /**
   * Open Details for the row. The row's Details button shows on hover and
   * while selected. It hides while Details already shows the row's sound.
   */
  onDetails(row: SoundRow): void;

  /**
   * The rename in progress while this row's sound is being renamed. The row
   * then shows a name field in place of the name.
   */
  renaming?: Renaming | null;
  editName?: SoundNameEditor;
}

/**
 * A sound's row. Beside its name a Details button shows on hover and while
 * selected. The toolbar has the selection's actions.
 */
export function SoundListRow({
  index,
  id,
  row,
  types,
  tracksColumn,
  playing,
  silent,
  focused,
  picked,
  pulse,
  onPointerDown,
  onClick,
  onDoubleClick,
  onPlay,
  onPickState,
  onDetails,
  renaming = null,
  editName,
}: SoundListRowProps) {
  return (
    <div
      id={id}
      className={`${styles.row} ${styles.sound}`}
      role="row"
      data-sound-index={index}
      data-sound-id={row?.sound_id}
      data-empty={silent || undefined}
      data-cursor={focused || undefined}
      aria-rowindex={index + 2}
      aria-selected={picked}
      aria-busy={!row}
      style={{ top: index * ROW_HEIGHT }}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div role="gridcell" className={styles.playCell}>
        {row && (
          <button
            type="button"
            className={styles.play}
            data-playing={playing}
            disabled={silent}
            aria-label={playLabel(row.name, playing)}
            title={silent ? (row.empty ?? undefined) : playTitle(playing)}
            tabIndex={focused ? 0 : -1}
            onDoubleClick={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation();
              onPlay(row);
            }}
          >
            <PlaybackIcon pause={playing} />
          </button>
        )}
      </div>
      <div role="gridcell" className={styles.number}>
        {row?.sound_id ?? ""}
      </div>
      <div role="gridcell" className={styles.name} aria-label={row?.name}>
        <RowName
          row={row}
          types={types}
          focused={focused}
          renaming={renaming}
          editName={editName}
          onPickState={onPickState}
          onDetails={onDetails}
        />
      </div>
      {tracksColumn && <div role="gridcell">{row && <TrackCount row={row} className={styles.tracks} />}</div>}
      <div role="gridcell">
        <span className={styles.kind} data-type={row?.sound_type} title={row ? typeTitle(row) : undefined}>
          {row ? typeLabel(row) : ""}
        </span>
      </div>
      {pulse !== null && <span key={pulse} className={styles.pulse} aria-hidden="true" />}
    </div>
  );
}
