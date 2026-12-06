import { type CSSProperties, useSyncExternalStore } from "react";
import type { ArchiveDocument } from "../../../shared/archives";
import { isMac } from "../../core/common";
import { ALL_KINDS } from "../../core/search/soundSearch";
import { useSettings } from "../../core/settings/settings";
import { labelPath } from "../../core/workspace/archiveLabel";
import { ArchiveSwitcher, HitsElsewhere, useSharesTab } from "../../ui/ArchiveSwitcher";
import { GameIcon } from "../../ui/GameIcon";
import { ArchiveVersion, PlatformBadge } from "../../ui/PlatformBadge";
import { badgeFamily } from "../../ui/platformBadgeModel";
import { MissingFilesPill } from "../missingFiles/MissingFilesPill";
import { currentDropHighlight, subscribeDropHighlight } from "../pasting/dropTarget";
import type { SoundPlayer } from "../player/SoundPlayer";
import { OpenProblemsPill } from "../repairing/OpenProblemsPill";
import { SEARCHING } from "./listStatusWords";
import { ROW_HEIGHT, type SoundListProps } from "./listViewModel";
import { emptyListText, LOAD_FAILED, soundCount } from "./listWords";
import styles from "./SoundList.module.css";
import { AwayPill, HiddenPill } from "./SoundListPills";
import { SoundListRow } from "./SoundListRow";
import { SoundTypeFilters } from "./SoundTypeFilters";
import { gridShortcuts, soundListKey } from "./soundListKeys";
import type { ListColumns } from "./useListColumns";
import { type RowEvents, useRowEvents } from "./useRowEvents";
import { type SoundListModel, useSoundList } from "./useSoundList";
import type { ListViewState } from "./useSoundListState";

interface ListHeadingProps {
  archive: ArchiveDocument;
  player: SoundPlayer;
  types: number;
  onTypesChange(types: number): void;
  model: SoundListModel;
}

function ListHeading({ archive, player, types, onTypesChange, model }: ListHeadingProps) {
  const sharesTab = useSharesTab(archive.id);
  const { statusBar } = useSettings();
  const innerName = sharesTab ? "" : archive.subtitle || archive.inner;
  const family = badgeFamily(archive);
  const { state, filters } = model;

  let count = SEARCHING;
  if (!model.filtering && state.total !== null) {
    count = soundCount(state.total, filters.partial);
  }

  return (
    <div className={styles.heading}>
      <div className={styles.titleBlock}>
        <h1>
          <GameIcon game={archive.game} size="heading" />
          {/* Qualifiers distinguish archives with identical names. */}
          <span className={styles.archiveName} title={labelPath(archive)}>
            {archive.title}
            {innerName && <span className={styles.inner}> / {innerName}</span>}
            {archive.qualifier && <span className={styles.inner}> ({archive.qualifier})</span>}
          </span>
          <PlatformBadge platform={archive.platform} family={family} large />
          <ArchiveVersion platform={archive.platform} version={archive.summary.version} family={family} />
        </h1>
        <ArchiveSwitcher id={archive.id} />
      </div>
      <div className={styles.headingActions}>
        <OpenProblemsPill archive={archive} />
        {/* The status bar takes over these details when visible. */}
        {!statusBar && <MissingFilesPill archive={archive} player={player} />}
        {!statusBar && (
          <span className={styles.count} aria-live="polite">
            {count}
          </span>
        )}
        <SoundTypeFilters
          types={types}
          summary={archive.summary}
          states={filters.stateSummary}
          onChange={onTypesChange}
        />
      </div>
    </div>
  );
}

/** The column headers. The ID header measures the archive's longest ID. */
function ColumnHeaders({ header }: { header: ListColumns }) {
  const labels = ["Playback", "ID", "Name"];
  if (header.tracksColumn) {
    labels.push("Tracks");
  }

  labels.push("Type");

  return (
    <div className={`${styles.row} ${styles.columns}`} role="row" aria-rowindex={1}>
      {labels.map((label, index) => (
        <div role="columnheader" key={label} aria-label={label}>
          {index > 0 && label}
          {index === 1 && (
            <span ref={header.idMeasure} className={styles.idMeasure} aria-hidden="true">
              {"0".repeat(header.idDigits)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

interface ListedSoundProps {
  index: number;
  model: SoundListModel;
  events: RowEvents;
  types: number;
}

/** One row of the list. A rename's error shows below the row being renamed. */
function ListedSound({ index, model, events, types }: ListedSoundProps) {
  const { rows, selection, playback, actions, header, reveal } = model;
  const row = rows.rowAt(index);

  // A rename started in Details' title shows its field there.
  const renaming = actions.renaming;
  const renamingHere = row !== undefined && renaming?.soundId === row.sound_id && renaming.where === "list";
  const named = renamingHere ? renaming : null;
  const errorLeft = header.widths.slice(0, 2).reduce((sum, width) => sum + width, 0) + 6;

  return (
    <>
      <SoundListRow
        index={index}
        id={rows.rowId(index)}
        row={row}
        types={types}
        tracksColumn={header.tracksColumn}
        playing={row ? playback.playing(row) : false}
        silent={row ? !playback.playable(row) : false}
        focused={model.state.selected === index}
        picked={selection.isPicked(index, row)}
        pulse={reveal.jump?.index === index ? reveal.jump.key : null}
        onPointerDown={event => events.press(event, index, row)}
        onClick={() => events.click(index)}
        onDoubleClick={() => events.doubleClick(index, row)}
        onPlay={sound => events.play(index, sound)}
        onPickState={(sound, state) => events.pickState(index, sound, state)}
        onDetails={sound => events.openDetails(index, sound)}
        renaming={named}
        editName={actions.editName}
      />
      {named?.error && (
        <p
          id={`rename-error-${named.soundId}`}
          className={styles.renameError}
          role="alert"
          style={{ top: (index + 1) * ROW_HEIGHT, left: errorLeft }}
        >
          {named.error}
        </p>
      )}
    </>
  );
}

interface SoundRowsProps {
  model: SoundListModel;
  archive: ArchiveDocument;
  types: number;
  player: SoundPlayer;
  detailsOpen: boolean;
  onOpenDetails: SoundListProps["onOpenDetails"];
  onDragPress: SoundListProps["onDragPress"];
}

/** The rows in view, placed on a canvas as tall as the whole list. */
function SoundRows({ model, archive, types, player, detailsOpen, onOpenDetails, onDragPress }: SoundRowsProps) {
  const events = useRowEvents({ model, archive, player, onOpenDetails, onDragPress });
  const carried = useSyncExternalStore(subscribeDropHighlight, () => currentDropHighlight().from === archive.id);
  const { state, rows, selection, actions } = model;

  const indices: number[] = [];
  for (let index = rows.start; index < rows.end; index++) {
    indices.push(index);
  }

  return (
    <div
      ref={actions.replaceDrop.ref}
      className={styles.canvas}
      role="rowgroup"
      style={{ height: (state.total ?? 0) * ROW_HEIGHT }}
      data-several={selection.picks ? true : undefined}
      data-carried={carried || undefined}
      data-details={detailsOpen || undefined}
    >
      {indices.map(index => (
        <ListedSound key={index} index={index} model={model} events={events} types={types} />
      ))}
      {actions.replaceDrop.overlay}
    </div>
  );
}

/** The load error, the loading note or the empty note in place of the rows. */
function ListMessage({ archiveId, state, types }: { archiveId: string; state: ListViewState; types: number }) {
  if (state.error) {
    return (
      <div className={styles.message} role="alert">
        <p>{LOAD_FAILED}</p>
        <p>{state.error}</p>
        <button type="button" className={styles.retry} onClick={state.reload}>
          Retry
        </button>
      </div>
    );
  }

  if (state.total === null) {
    return (
      <p className={styles.message} role="status">
        Loading…
      </p>
    );
  }

  if (state.total > 0) {
    return null;
  }

  return (
    <div className={styles.message}>
      <p className={styles.messageText}>{emptyListText(types !== ALL_KINDS, state.query !== "")}</p>
      <HitsElsewhere id={archiveId} />
    </div>
  );
}

/**
 * An archive's sound list with its title, count and filters. The list renders
 * only the rows in view and reads them from the cached pages of source.
 */
export function SoundList(props: SoundListProps) {
  const { archive, types, onTypesChange, player, onOpenDetails, onQueryChange, onDragPress } = props;
  const { detailsOpen = false, onCloseDetails, onOpenEditor } = props;
  const model = useSoundList(props);
  const { state, header, rows, reveal } = model;

  const keys = { model, archive, player, detailsOpen, onOpenDetails, onCloseDetails, onOpenEditor };
  const panelStyle = {
    "--sound-row-height": `${ROW_HEIGHT}px`,
    "--sound-columns": header.widths.map(width => `${width}px`).join(" "),
    "--sound-table-width": `${header.widths.reduce((sum, width) => sum + width, 0)}px`,
  } as CSSProperties;

  // The focused row is the active descendant only while it's rendered.
  const selected = state.selected;
  let activeRow: string | undefined;
  if (selected !== null && selected >= rows.start && selected < rows.end && model.selection.selectedRow) {
    activeRow = rows.rowId(selected);
  }

  return (
    <section className={styles.panel} aria-label="Sounds" style={panelStyle}>
      <ListHeading archive={archive} player={player} types={types} onTypesChange={onTypesChange} model={model} />
      <div
        ref={state.grid}
        className={styles.grid}
        role="grid"
        aria-label="Sounds"
        tabIndex={0}
        aria-multiselectable="true"
        aria-keyshortcuts={gridShortcuts(isMac())}
        aria-rowcount={state.total === null ? -1 : state.total + 1}
        aria-colcount={4}
        aria-activedescendant={activeRow}
        onContextMenu={model.actions.showSoundMenu}
        onKeyDown={event => soundListKey(keys, event)}
      >
        <div ref={state.viewport} className={styles.viewport} onScroll={state.onScroll}>
          <ColumnHeaders header={header} />
          <SoundRows
            model={model}
            archive={archive}
            types={types}
            player={player}
            detailsOpen={detailsOpen}
            onOpenDetails={onOpenDetails}
            onDragPress={onDragPress}
          />
        </div>
        {reveal.away.away && (
          <AwayPill
            away={reveal.away.away}
            name={reveal.away.awayName}
            keys={reveal.away.keys}
            onClick={reveal.jumpToSelected}
          />
        )}
        {reveal.hidden && (
          <HiddenPill
            key={reveal.hidden.key}
            hidden={reveal.hidden}
            types={types}
            shownState={model.filters.shownState}
            canClearSearch={Boolean(onQueryChange)}
            onShow={reveal.showHidden}
          />
        )}
        <ListMessage archiveId={archive.id} state={state} types={types} />
      </div>
      {model.actions.soundMenu}
      {model.actions.overlay}
    </section>
  );
}
