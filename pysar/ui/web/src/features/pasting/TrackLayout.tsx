import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useContext,
  useLayoutEffect,
  useRef,
} from "react";
import type { SequenceTrack, SequenceTracks } from "../../../shared/pasting";
import { count } from "../../core/wording/words";
import { CloseIcon, PlayIcon, StopIcon, WarningIcon } from "../../ui/icons";
import { LoopNote } from "./LoopNote";
import {
  columnLabel,
  columnsHint,
  intoStreamLabel,
  newColumnLabel,
  nextColumnTitle,
  playTrackLabel,
  QUIET_TRACK,
  quietTrackTitle,
  removeColumnLabel,
  removeColumnTitle,
  tracksLabel,
  whereLabel,
} from "./pasteWords";
import styles from "./StreamTracksPanel.module.css";
import {
  allInOne,
  fittedLayout,
  includeAll,
  isAllInOne,
  keyPlace,
  layoutPresets,
  layoutProblem,
  moveTrack,
  placeOf,
  presetOf,
  removeStreamTrack,
  type StreamLayout,
  sameLayout,
  silentStreamTracks,
  steppedLayout,
  streamTrackLimit,
} from "./streamLayout";
import { layoutProblemText, silenceText } from "./streamLayoutWords";
import { type PanelProps, SheetTracksContext, useHeard } from "./trackPanelContext";

/**
 * Where focus goes after a re-render removes the focused control.
 *
 * { remove: n } focuses the remove button nearest column n. { line: n }
 * focuses the checked radio of line n. "first" focuses the first line's
 * checked radio or checkbox.
 */
export type Refocus = { remove: number } | { line: number } | "first";

/**
 * The grid that puts each sequence track into a stream track or leaves it
 * out. Pointer and keyboard both work.
 */
export function Layout({
  id,
  plan,
  sound,
  choice,
  tracks,
  editable,
  dispatch,
}: PanelProps & { tracks: SequenceTracks }) {
  const lines = useRef<HTMLDivElement>(null);
  const refocus = useRef<Refocus | null>(null);
  const audition = useContext(SheetTracksContext)?.audition ?? null;
  const heard = useHeard(sound.soundId);
  const limit = streamTrackLimit(plan);
  const platform = plan.target.platform;
  const list = tracks.tracks;
  const layout = choice.layout ? fittedLayout(choice.layout, list, limit) : allInOne(list);
  const problem = layoutProblem(choice.layout ? layout : null, limit);
  const single = limit <= 1;
  const preset = presetOf(choice.layout ? layout : null, list, limit, platform);

  /** Store the layout as the sound's choice. All-in-one is stored as null. */
  function choose(next: StreamLayout) {
    dispatch({ type: "layout", soundId: sound.soundId, layout: isAllInOne(next) ? null : next });
  }

  // Runs after every render, before paint. When a change left a Refocus in
  // refocus, focus moves where it says.
  useLayoutEffect(() => {
    const wanted = refocus.current;
    const grid = lines.current;
    if (!wanted || !grid) {
      return;
    }

    refocus.current = null;
    if (typeof wanted === "object" && "line" in wanted) {
      grid
        .querySelectorAll<HTMLElement>('[role="radiogroup"]')
        [wanted.line]?.querySelector<HTMLElement>('[aria-checked="true"]')
        ?.focus();
      return;
    }
    const removes = grid.querySelectorAll<HTMLElement>("button[data-remove]");
    const near = typeof wanted === "object" ? removes[Math.min(wanted.remove, removes.length - 1)] : undefined;
    (near ?? grid.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], input[type="checkbox"]'))?.focus();
  });

  function removeColumn(place: number) {
    refocus.current = { remove: place };
    choose(removeStreamTrack(layout, place));
  }

  /**
   * Store a layout that moved the track on line index. Pass keys for a move
   * made with the keyboard.
   *
   * The move can add or remove columns, and the focused cell may go with
   * them. Focus then returns to the line's checked radio. That happens for a
   * keyboard move, or when focus was already in the grid.
   */
  function put(index: number, next: StreamLayout, keys = false) {
    if (next === layout || sameLayout(next, layout)) {
      return;
    }

    if (keys || lines.current?.contains(document.activeElement)) {
      refocus.current = { line: index };
    }
    choose(next);
  }

  // Radio-group keys: left and right step through places, up and down move
  // between lines. Modified keys are left alone because Cmd+1 and similar
  // shortcuts belong to the menus.
  function onCellKey(event: ReactKeyboardEvent<HTMLDivElement>, index: number, track: SequenceTrack) {
    if (event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const groups = lines.current?.querySelectorAll<HTMLElement>('[role="radiogroup"]');
      groups?.[index + (event.key === "ArrowUp" ? -1 : 1)]
        ?.querySelector<HTMLElement>('[aria-checked="true"]')
        ?.focus();
      return;
    }
    let next: StreamLayout;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      next = steppedLayout(layout, track.track, limit, event.key === "ArrowLeft" ? -1 : 1);
    } else if (event.key === "Home") {
      next = moveTrack(layout, track.track, 0, limit);
    } else if (event.key === "End") {
      next = moveTrack(layout, track.track, null, limit);
    } else {
      // A digit puts the track into that stream track. The number of the
      // "next" column adds a stream track. 0 leaves the track out.
      const wanted = keyPlace(layout, event.key, limit);
      if (wanted === undefined) {
        return;
      }

      next = moveTrack(layout, track.track, wanted, limit);
    }
    event.preventDefault();
    put(index, next, true);
  }

  // Stream tracks that hold only silent sequence tracks. They get a warning,
  // but the paste can still go ahead.
  const silent = silentStreamTracks(layout, list);
  const presets = single ? [] : layoutPresets(list, limit, platform);
  const out = layout.places.filter(each => each.place === null).length;

  // Index of the "next" column, or null when the target is at its track limit.
  const next = !single && layout.count < limit ? layout.count : null;
  const columns = { "--streams": layout.count, "--adds": next === null ? 0 : 1 } as CSSProperties;

  return (
    <div
      id={id}
      className={styles.panel}
      data-single={single || undefined}
      role="group"
      aria-label={tracksLabel(sound.name)}
    >
      <div className={styles.head}>
        <LoopNote tracks={tracks} className={styles.panelLoop} />
        {single ? (
          out > 0 && (
            <button
              type="button"
              className={styles.preset}
              disabled={!editable}
              onClick={() => {
                refocus.current = "first";
                choose(includeAll(layout));
              }}
            >
              Include all
            </button>
          )
        ) : (
          <div className={styles.presets} role="group" aria-label="Layouts">
            {presets.map(each => {
              const off = each.unavailable !== null;
              return (
                <button
                  key={each.id}
                  type="button"
                  className={styles.preset}
                  aria-pressed={preset === each.id}
                  aria-disabled={off || undefined}
                  disabled={!editable}
                  title={each.unavailable ?? each.hint}
                  onClick={() => {
                    if (!off) {
                      choose(each.layout);
                    }
                  }}
                >
                  {each.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div ref={lines} style={columns}>
        <div className={styles.gridHead}>
          <span />
          <span className={styles.headName}>Sequence track</span>
          <span className={styles.headNotes}>Notes</span>
          {single ? (
            <span className={styles.headInclude}>In the stream</span>
          ) : (
            <div className={styles.cells} title={columnsHint(limit)}>
              {Array.from({ length: layout.count }, (_, place) => (
                <span key={place} className={styles.column}>
                  <span>{place + 1}</span>
                  {layout.count > 1 && (
                    <button
                      type="button"
                      className={styles.remove}
                      disabled={!editable}
                      aria-label={removeColumnLabel(place + 1)}
                      title={removeColumnTitle(place + 1)}
                      data-remove=""
                      onClick={() => removeColumn(place)}
                    >
                      <CloseIcon />
                    </button>
                  )}
                </span>
              ))}
              {next === null ? (
                <span />
              ) : (
                <span className={styles.nextColumn} title={nextColumnTitle(next + 1, platform, limit)}>
                  {next + 1}
                </span>
              )}
              <span className={styles.outHead}>Leave out</span>
            </div>
          )}
        </div>

        {list.map((track, index) => {
          const place = placeOf(layout, track.track);
          const quiet = track.notes === 0;
          const playing = heard?.track === track.track;
          const [number, ...rest] = track.label.split(": ");
          return (
            <div
              key={track.track}
              className={styles.track}
              data-silent={quiet || undefined}
              data-out={place === null || undefined}
              data-heard={playing || undefined}
            >
              {audition ? (
                // The label stays the same while playing. aria-pressed carries
                // the state.
                <button
                  type="button"
                  className={styles.hear}
                  disabled={!editable || quiet}
                  aria-pressed={playing}
                  data-loading={(playing && heard?.loading) || undefined}
                  aria-label={playTrackLabel(track.label)}
                  title={quiet ? QUIET_TRACK : playing ? "Stop" : playTrackLabel(number ?? track.label)}
                  onClick={() => {
                    void audition.toggle(sound.soundId, track.track);
                  }}
                >
                  {playing ? <StopIcon /> : <PlayIcon />}
                </button>
              ) : (
                <span />
              )}
              <span className={styles.name} title={quiet ? quietTrackTitle(number ?? track.label) : track.label}>
                <span className={styles.number}>{number}</span>
                {rest.length > 0 && <span className={styles.plays}>{rest.join(": ")}</span>}
                {track.drums && <span className={styles.drums}>Drums</span>}
              </span>
              <span className={styles.notes}>{quiet ? "–" : count(track.notes)}</span>
              {single ? (
                <span className={styles.include}>
                  <input
                    type="checkbox"
                    className={styles.box}
                    checked={place !== null}
                    disabled={!editable}
                    aria-label={intoStreamLabel(track.label)}
                    onChange={event =>
                      put(index, moveTrack(layout, track.track, event.target.checked ? 0 : null, limit))
                    }
                  />
                </span>
              ) : (
                <div
                  className={styles.cells}
                  role="radiogroup"
                  aria-label={whereLabel(track.label)}
                  onKeyDown={event => onCellKey(event, index, track)}
                >
                  {Array.from({ length: layout.count }, (_, column) => (
                    <Cell
                      key={column}
                      place={column}
                      checked={place === column}
                      editable={editable}
                      label={columnLabel(column + 1)}
                      onChoose={() => put(index, moveTrack(layout, track.track, column, limit))}
                    />
                  ))}
                  {next === null ? (
                    <span />
                  ) : (
                    <Cell
                      key="next"
                      place={next}
                      checked={false}
                      editable={editable}
                      next
                      label={newColumnLabel(next + 1)}
                      onChoose={() => put(index, moveTrack(layout, track.track, next, limit))}
                    />
                  )}
                  <Cell
                    place={null}
                    checked={place === null}
                    editable={editable}
                    label="Leave out"
                    onChoose={() => put(index, moveTrack(layout, track.track, null, limit))}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {problem && (
        <p className={styles.problem} role="status">
          <WarningIcon className={styles.noteIcon} />
          <span>{layoutProblemText(problem)}</span>
        </p>
      )}
      {silent.length > 0 && (
        <p className={styles.silence} role="status">
          <WarningIcon className={styles.noteIcon} />
          <span>{silenceText(silent, layout.count)}</span>
        </p>
      )}
    </div>
  );
}

/**
 * One radio in a track's line. The radio stands for a stream track, or for
 * Leave out when place is null. Set next for the faint column that adds a
 * stream track.
 */
export function Cell({
  place,
  checked,
  editable,
  next = false,
  label,
  onChoose,
}: {
  place: number | null;
  checked: boolean;
  editable: boolean;
  next?: boolean;
  label: string;
  onChoose(): void;
}) {
  return (
    <button
      type="button"
      role="radio"
      className={styles.cell}
      aria-checked={checked}
      aria-label={label}
      tabIndex={checked ? 0 : -1}
      data-place={place ?? "out"}
      data-next={next || undefined}
      title={next ? label : undefined}
      disabled={!editable}
      onClick={onChoose}
    >
      <span className={styles.dot} aria-hidden="true" />
    </button>
  );
}
