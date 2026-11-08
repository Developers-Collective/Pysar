import {
  createContext, useContext, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { PastePlan, PasteSoundPlan, SequenceTrack, SequenceTracks } from "../../shared/pasting";
import { ChevronRightIcon, CloseIcon, CycleIcon, PlayIcon, StopIcon, TracksIcon, WarningIcon } from "../icons";
import { loopTime, SEQUENCE_LOOP_HINT, sequenceLoopText } from "./loopText";
import type { SoundChoice } from "./pasteChoices";
import type { LayoutAction } from "./pasteSheetModel";
import {
  allInOne, fittedLayout, includeAll, isAllInOne, keyPlace, layoutPresets, layoutProblem, layoutProblemText, layoutSummary, moveTrack, placeOf,
  presetOf, removeStreamTrack, sameLayout, silentStreamTracks, silenceText, steppedLayout, streamTrackLimit, type StreamLayout,
} from "./streamLayout";
import type { SequenceTracksStore, TracksEntry } from "./sequenceTracks";
import { heardIn, type TrackAudition } from "./trackAudition";
import styles from "./StreamTracksPanel.module.css";

// Track layout UI for a sequence that becomes a stream.
//
// TracksLine sits in the sound's row and summarizes the layout and loop. StreamTracksPanel
// opens under it with one line per sequence track. Each line has a solo button and radios
// for the stream tracks and Leave out. A faint "next" column adds a stream track. Wii
// streams have up to eight stereo tracks the game can fade on their own, hence presets like
// Drums apart. DS streams have one track, so the panel is just an include list. Layout logic
// is in streamLayout.ts. sequenceTracks.ts fetches tracks and trackAudition.ts plays them.

/** Shared by the sheet's rows: the track store and solo playback. */
export interface SheetTracks {
  store: SequenceTracksStore;
  /** Null without a sound player. */
  audition: TrackAudition | null;
}

export const SheetTracksContext = createContext<SheetTracks | null>(null);

const noSubscribe = () => () => {};

/** A sound's track entry. Requests it when want is set, ahead of the queue with soon. */
function useTracksEntry(sound: PasteSoundPlan, want: boolean, soon = false): TracksEntry | undefined {
  const store = useContext(SheetTracksContext)?.store ?? null;
  const entry = useSyncExternalStore(store?.subscribe ?? noSubscribe, () => store?.get(sound.soundId, sound.name));
  useEffect(() => {
    if (want && store) store.request(sound.soundId, sound.name, soon);
  }, [want, soon, store, sound.soundId, sound.name]);
  return entry;
}

/** The sound's track playing solo right now, if any. */
function useHeard(soundId: number): { track: number; loading: boolean } | null {
  const audition = useContext(SheetTracksContext)?.audition ?? null;
  const snapshot = useSyncExternalStore(audition?.subscribe ?? noSubscribe, audition?.snapshot ?? (() => ""));
  return heardIn(snapshot, soundId);
}

interface LineProps {
  plan: PastePlan;
  sound: PasteSoundPlan;
  choice: SoundChoice;
  open: boolean;
  panelId: string;
  /** Fetch tracks before the panel opens, to show the loop in the row. */
  prefetch: boolean;
  /** False while pasting. */
  editable: boolean;
  onToggle(): void;
  dispatch(action: LayoutAction): void;
}

/** The Tracks toggle and loop note in a sequence-to-stream row.

    When fresh tracks arrive (the source changed), it refits the chosen layout so the paste
    never names tracks the sequence no longer has. */
export function TracksLine({ plan, sound, choice, open, panelId, prefetch, editable, onToggle, dispatch }: LineProps) {
  const entry = useTracksEntry(sound, prefetch || open);
  const tracks = entry?.status === "ready" ? entry.tracks : null;
  const limit = streamTrackLimit(plan);
  const layout = choice.layout ?? null;
  const soundId = sound.soundId;
  useEffect(() => {
    if (!tracks || !layout || !editable) return;
    const fitted = fittedLayout(layout, tracks.tracks, limit);
    if (fitted !== layout) dispatch({ type: "layout", soundId, layout: isAllInOne(fitted) ? null : fitted });
  }, [tracks, layout, limit, editable, soundId, dispatch]);
  const summary = layoutSummary(layout, tracks?.tracks ?? null, limit, plan.target.platform);
  const problem = layoutProblem(layout, limit);
  return (
    <div className={styles.line}>
      <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={open ? panelId : undefined}
        data-problem={problem ? "" : undefined} data-changed={!isAllInOne(layout) || undefined}
        onClick={onToggle}>
        <TracksIcon className={styles.mixer} />
        <span className={styles.toggleLabel}>Tracks</span>
        <span className={styles.toggleSummary}>{summary}</span>
        {problem && <WarningIcon className={styles.toggleWarning} />}
        <ChevronRightIcon className={styles.chevron} />
      </button>
      {tracks ? <LoopNote tracks={tracks} className={styles.rowLoop} />
        : entry?.status === "loading" ? <span className={styles.loopPending} aria-hidden="true" />
          : entry?.status === "error" ? <span className={styles.rowLoop} data-error="" title={entry.message}><CycleIcon className={styles.loopIcon} />Loop unavailable</span> : null}
    </div>
  );
}

function LoopNote({ tracks, className }: { tracks: SequenceTracks; className: string | undefined }) {
  const { loop } = tracks;
  const title = loop ? `${SEQUENCE_LOOP_HINT}: from ${loopTime(loop.end)} back to ${loopTime(loop.start)}`
    : `The sequence doesn't loop: the stream ends at ${loopTime(tracks.duration)}`;
  return <span className={className} data-loops={loop !== null || undefined} title={title}><CycleIcon className={styles.loopIcon} />{sequenceLoopText(tracks)}</span>;
}

interface PanelProps {
  id: string;
  plan: PastePlan;
  sound: PasteSoundPlan;
  choice: SoundChoice;
  /** False while pasting. */
  editable: boolean;
  dispatch(action: LayoutAction): void;
}

/** The track layout panel under a sequence-to-stream row. Fetches tracks on first open. */
export function StreamTracksPanel({ id, plan, sound, choice, editable, dispatch }: PanelProps) {
  const store = useContext(SheetTracksContext)?.store ?? null;
  const entry = useTracksEntry(sound, true, true);
  if (!entry || entry.status === "loading") {
    return (
      <div id={id} className={styles.panel} role="status" aria-busy="true" aria-label={`Loading tracks for ${sound.name}`} data-loading="">
        {[0.72, 0.55, 0.64].map((width, index) => (
          <span key={index} className={styles.shimmer} style={{ "--width": width, "--order": index } as CSSProperties} />
        ))}
      </div>
    );
  }
  if (entry.status === "error") {
    return (
      <div id={id} className={styles.panel} data-error="">
        <p className={styles.panelError} role="alert"><WarningIcon className={styles.noteIcon} /><span>Couldn't load tracks. {entry.message}</span></p>
        <button type="button" className={styles.again} onClick={() => store?.retry(sound.soundId, sound.name)}>Retry</button>
      </div>
    );
  }
  return <Layout id={id} plan={plan} sound={sound} choice={choice} tracks={entry.tracks} editable={editable} dispatch={dispatch} />;
}

// Where focus goes after a re-render removes the focused control. remove: the nearest
// remove button. line: that line's checked radio. "first": the first line's control.
type Refocus = { remove: number } | { line: number } | "first";

function Layout({ id, plan, sound, choice, tracks, editable, dispatch }: PanelProps & { tracks: SequenceTracks }) {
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

  /** Stores the layout. All-in-one is stored as null, the default. */
  function choose(next: StreamLayout) {
    dispatch({ type: "layout", soundId: sound.soundId, layout: isAllInOne(next) ? null : next });
  }

  useLayoutEffect(() => {
    const wanted = refocus.current;
    const grid = lines.current;
    if (!wanted || !grid) return;
    refocus.current = null;
    if (typeof wanted === "object" && "line" in wanted) {
      grid.querySelectorAll<HTMLElement>('[role="radiogroup"]')[wanted.line]?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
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

  /** Applies a move. Focus follows the line if the move came from the keyboard or focus was
      already in the grid. Columns may have been added or removed. */
  function put(index: number, next: StreamLayout, keys = false) {
    if (next === layout || sameLayout(next, layout)) return;
    if (keys || lines.current?.contains(document.activeElement)) refocus.current = { line: index };
    choose(next);
  }

  // Radio-group keys: left and right step through places, up and down move between lines.
  // Modified keys are left alone because ⌘1 and the like belong to the menus.
  function onCellKey(event: ReactKeyboardEvent<HTMLDivElement>, index: number, track: SequenceTrack) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const groups = lines.current?.querySelectorAll<HTMLElement>('[role="radiogroup"]');
      groups?.[index + (event.key === "ArrowUp" ? -1 : 1)]?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
      return;
    }
    let next: StreamLayout;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") next = steppedLayout(layout, track.track, limit, event.key === "ArrowLeft" ? -1 : 1);
    else if (event.key === "Home") next = moveTrack(layout, track.track, 0, limit);
    else if (event.key === "End") next = moveTrack(layout, track.track, null, limit);
    else {
      // Digits pick a stream track (the next one's number adds it) and 0 leaves the track out.
      const wanted = keyPlace(layout, event.key, limit);
      if (wanted === undefined) return;
      next = moveTrack(layout, track.track, wanted, limit);
    }
    event.preventDefault();
    put(index, next, true);
  }

  // Stream tracks with only silent tracks. A warning, not a blocker.
  const silent = silentStreamTracks(layout, list);
  const presets = single ? [] : layoutPresets(list, limit, platform);
  const out = layout.places.filter(each => each.place === null).length;
  // Index of the "next" column, or null when the target is at its track limit.
  const next = !single && layout.count < limit ? layout.count : null;
  const columns = { "--streams": layout.count, "--adds": next === null ? 0 : 1 } as CSSProperties;

  return (
    <div id={id} className={styles.panel} data-single={single || undefined} role="group" aria-label={`Stream tracks for ${sound.name}`}>
      <div className={styles.head}>
        <LoopNote tracks={tracks} className={styles.panelLoop} />
        {single ? (
          out > 0 && (
            <button type="button" className={styles.preset} disabled={!editable}
              onClick={() => { refocus.current = "first"; choose(includeAll(layout)); }}>Include all</button>
          )
        ) : (
          <div className={styles.presets} role="group" aria-label="Layouts">
            {presets.map(each => {
              const off = each.unavailable !== null;
              return (
                <button key={each.id} type="button" className={styles.preset} aria-pressed={preset === each.id} aria-disabled={off || undefined}
                  disabled={!editable} title={each.unavailable ?? each.hint}
                  onClick={() => { if (!off) choose(each.layout); }}>{each.label}</button>
              );
            })}
          </div>
        )}
      </div>

      <div ref={lines} className={styles.grid} style={columns}>
        <div className={styles.gridHead}>
          <span />
          <span className={styles.headName}>Sequence track</span>
          <span className={styles.headNotes}>Notes</span>
          {single ? <span className={styles.headInclude}>In the stream</span> : (
            <div className={styles.cells}>
              {Array.from({ length: layout.count }, (_, place) => (
                <span key={place} className={styles.column}>
                  <span className={styles.columnNumber}>{place + 1}</span>
                  {layout.count > 1 && (
                    <button type="button" className={styles.remove} disabled={!editable} aria-label={`Remove stream track ${place + 1}`}
                      title={`Remove stream track ${place + 1}: its tracks go into ${place === 0 ? "the next one" : "stream track 1"}`}
                      data-remove="" onClick={() => removeColumn(place)}><CloseIcon /></button>
                  )}
                </span>
              ))}
              {next === null ? <span /> : (
                <span className={styles.nextColumn} title={`Stream track ${next + 1}: a track put here starts it (${platform} streams have ${limit} at most)`}>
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
          const [number, ...rest] = track.label.split(" · ");
          return (
            <div key={track.track} className={styles.track} data-silent={quiet || undefined} data-out={place === null || undefined}
              data-heard={playing || undefined}>
              {audition ? (
                // The label stays the same while playing. aria-pressed carries the state.
                <button type="button" className={styles.hear} disabled={!editable || quiet} aria-pressed={playing}
                  data-loading={(playing && heard?.loading) || undefined} aria-label={`Play ${track.label}`}
                  title={quiet ? "It plays no notes" : playing ? "Stop" : `Play ${number}`}
                  onClick={() => { void audition.toggle(sound.soundId, track.track); }}>
                  {playing ? <StopIcon /> : <PlayIcon />}
                </button>
              ) : <span />}
              <span className={styles.name} title={quiet ? `${track.label}: it plays no notes, but what it does to the others stays` : track.label}>
                <span className={styles.number}>{number}</span>
                {rest.length > 0 && <span className={styles.plays}>{rest.join(" · ")}</span>}
                {track.drums && <span className={styles.drums}>Drums</span>}
              </span>
              <span className={styles.notes}>{quiet ? "–" : track.notes.toLocaleString("en-US")}</span>
              {single ? (
                <span className={styles.include}>
                  <input type="checkbox" className={styles.box} checked={place !== null} disabled={!editable}
                    aria-label={`${track.label} goes into the stream`}
                    onChange={event => put(index, moveTrack(layout, track.track, event.target.checked ? 0 : null, limit))} />
                </span>
              ) : (
                <div className={styles.cells} role="radiogroup" aria-label={`Where ${track.label} goes`}
                  onKeyDown={event => onCellKey(event, index, track)}>
                  {Array.from({ length: layout.count }, (_, column) => (
                    <Cell key={column} place={column} checked={place === column} editable={editable}
                      label={`Stream track ${column + 1}`} onChoose={() => put(index, moveTrack(layout, track.track, column, limit))} />
                  ))}
                  {next === null ? <span /> : (
                    <Cell key="next" place={next} checked={false} editable={editable} next label={`New stream track ${next + 1}`}
                      onChoose={() => put(index, moveTrack(layout, track.track, next, limit))} />
                  )}
                  <Cell place={null} checked={place === null} editable={editable} label="Leave out"
                    onChoose={() => put(index, moveTrack(layout, track.track, null, limit))} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {problem && <p className={styles.problem} role="status"><WarningIcon className={styles.noteIcon} /><span>{layoutProblemText(problem)}</span></p>}
      {silent.length > 0 && (
        <p className={styles.silence} role="status"><WarningIcon className={styles.noteIcon} /><span>{silenceText(silent, layout.count)}</span></p>
      )}
      {!single && <p className={styles.hint}>Stereo tracks can fade independently. Maximum: {limit}.</p>}
    </div>
  );
}

/** One radio in a line: a stream track, the next one (next), or Leave out (place null). */
function Cell({ place, checked, editable, next = false, label, onChoose }: {
  place: number | null; checked: boolean; editable: boolean; next?: boolean; label: string; onChoose(): void;
}) {
  return (
    <button type="button" role="radio" className={styles.cell} aria-checked={checked} aria-label={label} tabIndex={checked ? 0 : -1}
      data-place={place ?? "out"} data-next={next || undefined} title={next ? label : undefined} disabled={!editable} onClick={onChoose}>
      <span className={styles.dot} aria-hidden="true" />
    </button>
  );
}
