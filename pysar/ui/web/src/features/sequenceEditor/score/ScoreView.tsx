import { type CSSProperties } from "react";
import { clamp } from "../../../core/common";
import { plural } from "../../../core/wording/words";
import { AuditionIcon, FollowIcon, LoopIcon, MinusIcon, PlusIcon, SmallCloseIcon } from "../../../ui/icons";
import { ToolbarTakeover } from "../../../ui/toolbar/ToolbarPlace";
import { formatPlaybackTime as time } from "../../player/playerTime";
import { EventLanes } from "./EventLanes";
import { GRIDS, type Grid } from "./editing/noteOverlay";
import { LaneHeader } from "./LaneHeader";
import styles from "./Score.module.css";
import { Navigator, Placeholder, ScoreState } from "./ScoreParts";
import { Flag } from "./scoreFlags";
import { barOf } from "./scoreLinesModel";
import type { ScoreViewProps } from "./scoreViewTypes";
import {
  CLOCK_TITLE,
  flagTitle,
  GLOBAL_TITLE,
  HEAR_NOTES,
  HEAR_ORIGINAL,
  HOLDS_TITLE,
  loopFlagTitle,
  NO_SCORES,
  noNotesFrom,
  notesOnTracks,
  ORIGINAL_PLAYING,
  RULER_TITLE,
  STOP_HEARING_NOTES,
  selectionLines,
  snapTitle,
  ZOOM_OUT_TITLE,
  zoomInTitle,
} from "./scoreWords";
import { useScoreView } from "./useScoreView";
import { MAX_PPS } from "./useScoreViewport";

/**
 * The sequence editor's score: a bar of score tools over the ruler, the flags
 * and one lane per track. The overview strip sits below. The app's player bar
 * plays the draft. The state and the handlers come from useScoreView.
 */
export function ScoreView(props: ScoreViewProps) {
  const score = useScoreView(props);

  const { loop } = score;

  return (
    <section
      ref={score.root}
      className={styles.score}
      aria-label="Score"
      tabIndex={-1}
      data-score
      data-score-ready={score.model ? "" : undefined}
      data-narrow={score.narrow || undefined}
      data-stale={score.live.current.stale || undefined}
      data-flagless={score.flagless || undefined}
      style={{ "--header": `${score.headerWidth}px` } as CSSProperties}
      onKeyDown={event => {
        if (
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLSelectElement ||
          event.defaultPrevented
        ) {
          return;
        }

        // Delegate note shortcuts (arrows, Delete, Cmd/Ctrl+D/A/Z) to gestures.
        const editing =
          event.target instanceof HTMLButtonElement && event.key !== "Escape" ? null : score.gestureContext();
        if (editing && score.gestures.current.key(event, editing)) {
          event.preventDefault();
          return;
        }
        if (event.key === " " && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          score.togglePlay();
        } else if (event.key === "Escape" && (props.selected.size || score.range)) {
          event.preventDefault();
          props.onSelect([], "replace");
          score.setRange(null);
        } else if ((event.key === "=" || event.key === "+") && !event.metaKey) {
          event.preventDefault();
          score.zoomBy(1.5);
        } else if (event.key === "-" && !event.metaKey) {
          event.preventDefault();
          score.zoomBy(1 / 1.5);
        }

        // Bar buttons handle their own Enter.
        else if (event.key === "Enter" && score.selectedNotes[0] && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          props.onReveal([...score.selectedNotes].sort((a, b) => a.line - b.line)[0]!.line);
        }
      }}
    >
      {/* The player bar plays the draft. Like Logic's display, it also shows
        the bar and the tempo where the score is. */}
      <ToolbarTakeover at="display">
        <span className={styles.display} ref={score.readout} title={CLOCK_TITLE} />
      </ToolbarTakeover>
      {/* The score's bar starts with Follow and Hear original */}
      <div className={styles.bar}>
        <div className={styles.position} role="group" aria-label="Score position">
          <button
            type="button"
            className={styles.tool}
            aria-pressed={score.follow}
            aria-label="Follow playback"
            title={score.follow ? "Stop following playback" : "Follow playback"}
            onClick={() => score.setFollow(!score.follow)}
          >
            <FollowIcon />
          </button>
          {/* Pressed while the archive's version plays instead of the draft.
            The playhead then follows the archive's version */}
          {props.dirty && (
            <button
              type="button"
              className={styles.original}
              aria-pressed={score.coarse.current && !score.coarse.draft && score.current}
              title={score.coarse.current && !score.coarse.draft && score.current ? ORIGINAL_PLAYING : HEAR_ORIGINAL}
              aria-label="Hear original"
              onClick={props.onPlayOriginal}
            >
              <span data-long>Hear original</span>
              <span data-short>Original</span>
            </button>
          )}
        </div>
        {props.tools}
        <div className={styles.middle}>
          {score.selectedNotes.length > 0 && (
            <span className={styles.selection} role="status">
              <span>{plural(score.selectedNotes.length, "note")}</span>
              <span className={styles.selectionLines} title={score.selectedLines.slice(0, 40).join(", ")}>
                {selectionLines(score.selectedLines)}
              </span>
              <button
                type="button"
                aria-label="Clear selection"
                title="Clear selection (Esc)"
                onClick={() => {
                  props.onSelect([], "replace");
                  score.setRange(null);
                }}
              >
                <SmallCloseIcon />
              </button>
            </span>
          )}
          {score.model ? (
            <ScoreState
              status={score.status}
              message={props.message}
              short={score.narrow}
              compact={score.size.width < 1100}
              onProblems={props.onProblems}
            />
          ) : (
            score.status === "missing" && (
              <span className={styles.state} title={NO_SCORES}>
                Score unavailable
              </span>
            )
          )}
          {props.editing?.notice && (
            <span className={styles.notice} role="status" title={props.editing.notice}>
              {props.editing.notice}
            </span>
          )}
        </div>
        {score.events.hasGlobal && (
          <button
            type="button"
            className={styles.globalToggle}
            aria-pressed={score.globalOpen}
            title={GLOBAL_TITLE}
            onClick={() => score.setGlobalOpen(!score.globalOpen)}
          >
            Global tracks
          </button>
        )}
        {props.editing && score.model && score.snaps && (
          <label className={styles.snap} title={snapTitle()}>
            Snap
            <select value={score.grid} onChange={event => score.setGrid(event.target.value as Grid)}>
              {GRIDS.map(each => (
                <option key={each.grid} value={each.grid} title={each.title}>
                  {each.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          className={styles.tool}
          aria-pressed={score.audition}
          aria-label="Hear notes"
          title={score.audition ? STOP_HEARING_NOTES : HEAR_NOTES}
          onClick={() => score.setAudition(!score.audition)}
        >
          <AuditionIcon muted={!score.audition} />
        </button>
        <div className={styles.zoom} role="group" aria-label="Zoom">
          <button
            type="button"
            className={styles.tool}
            data-zoom="out"
            aria-label="Zoom out"
            title={ZOOM_OUT_TITLE}
            disabled={score.fitted || !score.model}
            onClick={() => score.zoomBy(1 / 1.6)}
          >
            <MinusIcon />
          </button>
          <button
            type="button"
            className={styles.fit}
            aria-pressed={score.fitted}
            disabled={!score.model}
            onClick={() => {
              score.setPps(null);
              score.setScroll(0);
            }}
          >
            Fit
          </button>
          <button
            type="button"
            className={styles.tool}
            data-zoom="in"
            aria-label="Zoom in"
            title={zoomInTitle()}
            disabled={!score.model || score.zoom >= MAX_PPS}
            onClick={() => score.zoomBy(1.6)}
          >
            <PlusIcon />
          </button>
        </div>
        {props.layout}
      </div>
      {props.banner}

      {!(score.status === "missing" && !score.model) && (
        <div className={styles.grid}>
          <div className={styles.corner}>
            {score.model && (
              <span
                title={notesOnTracks(
                  score.model.score.notes.length,
                  score.model.tracks.length,
                  score.model.score.truncated,
                )}
              >
                {plural(score.model.tracks.length, "track")}
                {score.model.score.truncated ? "+" : ""}
              </span>
            )}
          </div>
          <div
            className={styles.ruler}
            data-score-timeline
            role="slider"
            tabIndex={0}
            aria-label="Play from"
            aria-valuemin={0}
            aria-valuemax={Math.round(score.scale * 100) / 100}
            aria-valuenow={Math.round(score.cursor * 100) / 100}
            aria-valuetext={time(score.cursor)}
            title={RULER_TITLE}
            onPointerDown={score.pointer.onRulerDown}
            onPointerMove={score.pointer.onRulerMove}
            onPointerUp={score.pointer.onRulerUp}
            onPointerCancel={score.pointer.releaseRuler}
            onLostPointerCapture={score.pointer.releaseRuler}
            onDoubleClick={event => {
              if (props.canPlay && !score.current) {
                props.onPlay(score.timeAtX(event.clientX), score.heard ?? undefined);
              }
            }}
            onKeyDown={event => {
              if (!score.model) {
                return;
              }

              const step = score.model.timeAt(score.model.barTicks / 4) - score.model.timeAt(0);
              const move = { ArrowLeft: -step, ArrowRight: step, PageUp: -step * 4, PageDown: step * 4 }[event.key];
              if (move !== undefined) {
                event.preventDefault();
                score.seekOrSet(clamp((score.playback.current.position ?? score.cursor) + move, 0, score.scale));
              } else if (event.key === "Home") {
                event.preventDefault();
                score.seekOrSet(0);
              }
            }}
          >
            <canvas ref={score.rulerCanvas} className={styles.rulerCanvas} />
            {/* The loop as a band along the ruler, like Logic's cycle area */}
            {loop && (
              <span
                className={styles.loopBand}
                aria-hidden="true"
                style={{
                  left: (loop.start - score.left) * score.zoom,
                  width: (loop.end - loop.start) * score.zoom,
                }}
              />
            )}
          </div>
          <div className={styles.flagsCorner} />
          <div className={styles.flags} data-score-timeline aria-label="Marks">
            {score.model?.score.holds && (
              <span className={styles.holds} title={HOLDS_TITLE}>
                Holds its last notes
              </span>
            )}
            {loop && (
              <Flag
                x={(loop.start - score.left) * score.zoom}
                kind="loop"
                title={loopFlagTitle(time(loop.start), barOf(score.model!, loop.start), time(loop.end))}
                onClick={() => score.seekOrSet(loop.start)}
              >
                <LoopIcon />
                Loop
              </Flag>
            )}
            {score.flags.map(({ mark: flag, room, name }) => (
              <Flag
                key={`${flag.kind}-${flag.at}-${flag.line}-${flag.name}`}
                x={Math.max(0, (flag.at - score.left) * score.zoom)}
                room={room}
                kind={flag.kind}
                title={flagTitle(
                  flag.kind === "tempo" ? "Tempo change" : (flag.name ?? ""),
                  barOf(score.model!, flag.at),
                  time(flag.at),
                  flag.line ? props.toLine(flag.line) : null,
                )}
                onClick={() => {
                  if (flag.line) {
                    props.onReveal(flag.line);
                  }
                }}
              >
                {flag.kind === "tempo" ? `♩ ${flag.name ?? ""}` : name}
              </Flag>
            ))}
          </div>
          <div className={styles.lanes} ref={score.lanesScroller}>
            {!score.model ? (
              <Placeholder status={score.status} message={props.message} onRetry={props.onRetry} />
            ) : !score.hasNotes ? (
              <p className={styles.empty}>{noNotesFrom(props.label)}</p>
            ) : (
              <div className={styles.lanesContent} style={{ height: score.total }}>
                {score.rows.map(row => (
                  <LaneHeader
                    key={row.track.track}
                    row={row}
                    narrow={score.narrow}
                    muted={score.heardSet ? !score.heardSet.has(row.track.track) : false}
                    soloed={Boolean(score.heardSet && score.heard!.length === 1 && score.heard![0] === row.track.track)}
                    onExpand={() => score.toggleExpanded(row.track.track)}
                    onMute={() => score.mute(row.track.track)}
                    onSolo={() => score.solo(row.track.track)}
                    led={element => {
                      if (element) {
                        score.leds.current.set(row.track.track, element);
                      } else {
                        score.leds.current.delete(row.track.track);
                      }
                    }}
                    onKey={key => props.onAudition(row.track.track, key, 100, 0.6)}
                    onCode={props.onTrackCode ? () => props.onTrackCode!(row.track.track) : undefined}
                    followed={props.followTrack === row.track.track}
                    onFollow={
                      props.onFollowTrack
                        ? () => props.onFollowTrack!(props.followTrack === row.track.track ? null : row.track.track)
                        : undefined
                    }
                  />
                ))}
                <div
                  className={styles.body}
                  ref={score.body}
                  data-score-lanes
                  data-score-timeline
                  style={{ height: score.total }}
                  onPointerDown={score.pointer.onBodyDown}
                  onPointerMove={score.pointer.onBodyMove}
                  onPointerUp={score.pointer.onBodyUp}
                  onPointerCancel={score.pointer.cancelBodyDrag}
                  onLostPointerCapture={score.pointer.cancelBodyDrag}
                  onPointerLeave={score.pointer.onBodyLeave}
                  onDoubleClick={event => {
                    // Draw a new note in an empty spot of an open lane.
                    const editing = score.gestureContext();
                    if (editing && score.gestures.current.doubleClick(event, editing)) {
                      return;
                    }

                    if (score.hitNote(event.clientX, event.clientY) === null && props.canPlay && !score.current) {
                      props.onPlay(score.timeAtX(event.clientX), score.heard ?? undefined);
                    }
                  }}
                >
                  {score.rows.map(row => (
                    <canvas
                      key={row.track.track}
                      className={styles.lane}
                      data-score-lane={row.track.track}
                      data-low={row.expanded ? row.track.low : undefined}
                      data-high={row.expanded ? row.track.high : undefined}
                      data-strip={row.strip || undefined}
                      ref={element => {
                        if (element) {
                          score.canvases.current.set(row.track.track, element);
                        } else {
                          score.canvases.current.delete(row.track.track);
                        }
                      }}
                      style={{ top: row.top, height: row.height }}
                    />
                  ))}
                  <div className={styles.marquee} ref={score.marquee} hidden />
                </div>
                <EventLanes
                  layout={score.events}
                  model={score.model}
                  rows={score.rows}
                  zoom={score.zoom}
                  left={score.left}
                  width={score.width}
                  narrow={score.narrow}
                  stale={score.status === "stale" || score.status === "error"}
                  editor={props.editor}
                  toLine={props.toLine}
                  onReveal={props.onReveal}
                  place={props.editing?.placeLine}
                  step={score.step}
                />
              </div>
            )}
          </div>
          <div className={styles.playhead} ref={score.playhead} hidden aria-hidden="true" />
          {!score.current && score.model && score.cursor > 0 && (
            <div
              className={styles.cursor}
              aria-hidden="true"
              style={{ transform: `translateX(${(score.cursor - score.left) * score.zoom}px)` }}
              hidden={
                (score.cursor - score.left) * score.zoom < 0 || (score.cursor - score.left) * score.zoom > score.width
              }
            />
          )}
        </div>
      )}
      {score.model && !score.fitted && (
        <Navigator
          canvas={score.navigatorCanvas}
          left={score.left}
          span={score.width / score.zoom}
          scale={score.scale}
          onScroll={at => score.setScroll(clamp(at, 0, score.maxScroll))}
        />
      )}
      <div className={styles.tooltip} ref={score.tooltip} hidden role="tooltip" />
    </section>
  );
}
