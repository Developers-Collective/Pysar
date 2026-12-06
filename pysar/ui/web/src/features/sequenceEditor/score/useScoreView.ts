import { useEffect, useMemo, useRef, useState } from "react";
import type { PreviewSelection } from "../../../../shared/playback";
import { clamp } from "../../../core/common";
import { useColorMode } from "../../../core/settings/settings";
import { type Live, type Playback } from "./drawingModel";
import { rowsEnd, spaceRows, useEventLanes } from "./EventLanes";
import { NoteGestures } from "./editing/noteGestures";
import { type Grid, gridTicks, type NoteOverlay } from "./editing/noteOverlay";
import { layoutLanes, VELOCITY_STRIP } from "./laneLayout";
import { flagsOf } from "./scoreFlags";
import { type ScoreModel, withOverlay } from "./scoreModel";
import { type Coarse, FEW_TRACKS, reducedMotion, type ScoreViewProps } from "./scoreViewTypes";
import { useScoreDrawing } from "./useScoreDrawing";
import { useScorePlayback } from "./useScorePlayback";
import { useScorePointer } from "./useScorePointer";
import { useScoreViewport } from "./useScoreViewport";

/**
 * Gather the state and the handlers that ScoreView renders with.
 *
 * The hook ties together the viewport, the lane layout, playback, mute and
 * solo, and the pointer. It also animates small edits and saves the view
 * state in prefs.
 */
export function useScoreView(props: ScoreViewProps) {
  const { archive, sound, player, prefs, status } = props;

  // The canvases read the theme's colors when they draw. A new color mode
  // renders the score again, and the canvases redraw.
  useColorMode();

  // Overlay for a drag in progress or edits whose score hasn't arrived yet.
  const [dragOverlay, setDragOverlay] = useState<NoteOverlay | null>(null);
  const editingOverlay = props.editing?.overlay ?? null;
  const model = useMemo(
    () => (props.model ? withOverlay(props.model, dragOverlay ?? editingOverlay) : null),
    [props.model, dragOverlay, editingOverlay],
  );
  const gestures = useRef(new NoteGestures());

  // Snap grid for moving, drawing and resizing notes.
  const [grid, setGrid] = useState<Grid>(prefs.grid ?? "1/16");
  const step = props.model ? gridTicks(grid, props.model.score.timebase || 48) : 1;
  useEffect(() => {
    prefs.grid = grid;
  }, [grid, prefs]);
  const root = useRef<HTMLDivElement>(null);
  const lanesScroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const rulerCanvas = useRef<HTMLCanvasElement>(null);
  const navigatorCanvas = useRef<HTMLCanvasElement>(null);
  const playhead = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const marquee = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const canvases = useRef(new Map<number, HTMLCanvasElement>());
  const leds = useRef(new Map<number, HTMLSpanElement>());

  // Position goes straight to the playhead and lanes many times a second
  // without rendering. Coarser state like the current sound or its tracks
  // re-renders.
  const playback = useRef<Playback>({ position: null, playing: false });
  const live = useRef<Live>(null!);
  const { size, narrow, headerWidth, width, scale, pps, setPps, zoom, fitted, setScroll, maxScroll, left, zoomBy } =
    useScoreViewport({
      root,
      lanesScroller,
      body,
      live,
      playback,
      model,
      prefs,
    });
  const [expanded, setExpanded] = useState(() => new Set(prefs.expanded ?? []));
  const [chosen, setChosen] = useState(prefs.expanded !== null);

  // Open every lane of a small score until the user toggles one.
  const shown = useMemo(
    () =>
      !chosen && model && model.tracks.length <= FEW_TRACKS
        ? new Set(model.tracks.map(track => track.track))
        : expanded,
    [chosen, model, expanded],
  );
  const [range, setRange] = useState<[number, number] | null>(null);
  const [cursor, setCursor] = useState(0);
  const [ownFollow, setOwnFollow] = useState(prefs.follow);
  const follow = props.follow ?? ownFollow;
  const setFollow = props.onFollow ?? setOwnFollow;
  const [audition, setAudition] = useState(prefs.audition);
  const [pendingHeard, setPendingHeard] = useState<number[] | null>(null);
  const [coarse, setCoarse] = useState<Coarse>({
    current: false,
    status: "idle",
    tracks: null,
    options: null,
    looping: false,
    draft: false,
  });
  useEffect(() => {
    prefs.pps = pps;
    prefs.scroll = left;
    prefs.follow = follow;
    prefs.audition = audition;
    prefs.expanded = chosen ? [...expanded] : null;
  });

  // Global tracks, like Logic's: the labels row and the Song lane. They're
  // hidden until the score bar's switch shows them.
  const [globalOpen, setGlobalOpen] = useState(false);
  const events = useEventLanes(props.model, globalOpen);
  const lanesRoom = Math.max(0, size.lanes - events.room(shown));
  const strip = props.editing ? VELOCITY_STRIP : 0;
  const laneRows = useMemo(
    () => layoutLanes(model?.tracks ?? [], shown, lanesRoom, strip),
    [model, shown, lanesRoom, strip],
  );
  const rows = useMemo(() => spaceRows(laneRows, events), [laneRows, events]);
  const total = rowsEnd(rows, events);

  const heard = coarse.current && coarse.tracks ? coarse.tracks : pendingHeard;
  const [intro] = useState(() => ({ at: 0, model: null as ScoreModel | null }));
  const tween = useRef<Live["tween"]>(null);
  const previous = useRef<ScoreModel | null>(null);
  if (previous.current !== model) {
    // Animate an edit that moved a few notes. Skip it for another sequence or a
    // large change.
    const before = previous.current?.score.notes;
    const after = model?.score.notes;
    const moved =
      before && after && before.length === after.length
        ? after.reduce((sum, note, i) => sum + Number(note.key !== before[i]!.key || note.at !== before[i]!.at), 0)
        : Infinity;
    tween.current = moved > 0 && moved <= 96 && !reducedMotion() ? { from: before!, at: performance.now() } : null;

    // The overlay already shows this edit's result, only with other indices.
    // Don't animate.
    if (previous.current?.base && model && !model.base) {
      tween.current = null;
    }
    if (model && !intro.model) {
      intro.model = model;
      intro.at = reducedMotion() ? 0 : performance.now();
    }
    previous.current = model;
  }
  live.current = {
    model,
    rows,
    width,
    zoom,
    left,
    selected: props.selected,
    cursorNotes: props.cursorNotes,
    changedNotes: props.changedNotes,
    pulse: props.pulse,
    range,
    heard: heard ? new Set(heard) : null,
    playback: playback.current,
    cursor,
    hover: live.current?.hover ?? null,
    stale: status === "stale" || status === "error",
    intro: intro.at,
    tween: tween.current,
    edit:
      props.editing && !props.editing.off
        ? {
            step,
            velocity: index => props.editing!.velocityOf(index),
            edge: gestures.current.edge,
          }
        : null,
  };
  const { requestDraw } = useScoreDrawing(live, root, canvases, rulerCanvas, navigatorCanvas, body);
  const { rangePlays } = useScorePlayback({
    live,
    playback,
    playhead,
    readout,
    player,
    archive,
    sound,
    setCoarse,
    leds,
    requestDraw,
    range,
    coarse,
    follow,
    setScroll,
  });

  // Scroll the cursor line's notes into view unless one is visible.
  useEffect(() => {
    if (!props.reveal || !model || fitted) {
      return;
    }

    const notes = [...props.cursorNotes].map(index => model.score.notes[index]!).filter(Boolean);
    if (!notes.length) {
      return;
    }

    const span = width / zoom;
    if (notes.some(note => note.end >= left && note.at <= left + span)) {
      return;
    }

    const first = notes.reduce((a, b) => (a.at <= b.at ? a : b));
    setScroll(clamp(first.at - span * 0.2, 0, maxScroll));
  }, [props.reveal]);

  const current = coarse.current && ["playing", "paused", "loading"].includes(coarse.status);
  const playing = coarse.current && (coarse.status === "playing" || coarse.status === "loading");
  function seekOrSet(at: number) {
    setCursor(at);
    if (current && player.getSnapshot().duration !== null) {
      player.seek(at);
    }
  }

  /**
   * Play or pause the score. A paused sound resumes where it stopped, unless a
   * range is picked away from that spot. Play then starts at the range's
   * start. When this sound isn't playing, Play starts at the range's start or
   * at the play-from cursor.
   */
  function togglePlay() {
    const position = playback.current.position;
    const inRange = Boolean(range && position !== null && position >= range[0] - 0.05 && position < range[1]);
    if (current && (playing || !range || inRange || !props.canPlay)) {
      if (range && !playing && inRange) {
        rangePlays.current = range;
      }
      player.toggle();
    } else if (props.canPlay) {
      rangePlays.current = range;
      props.onPlay(range ? range[0] : cursor, heard ?? undefined);
    }
  }

  const pointer = useScorePointer({
    props,
    model,
    rows,
    zoom,
    left,
    scale,
    width,
    total,
    size,
    step,
    audition,
    root,
    body,
    rulerCanvas,
    marquee,
    tooltip,
    live,
    gestures,
    setDragOverlay,
    setRange,
    setCursor,
    seekOrSet,
    requestDraw,
  });
  const { timeAtX, hitNote, gestureContext } = pointer;

  // Apply mute and solo live while this sound plays, matching the player mixer.
  function hear(next: number[]): void {
    const all = model?.tracks.map(track => track.track) ?? [];
    const sorted = all.filter(track => next.includes(track));
    if (!sorted.length) {
      return;
    }

    const tracks = sorted.length === all.length ? undefined : sorted;
    const snapshot = player.getSnapshot();
    if (coarse.current && coarse.options && current) {
      const selection: PreviewSelection = {
        ...(snapshot.selection.sequenceDraft ? { sequenceDraft: snapshot.selection.sequenceDraft } : {}),
        ...(snapshot.selection.variation ? { variation: snapshot.selection.variation } : {}),
        ...(tracks ? { tracks: tracks.filter(track => coarse.options!.includes(track)) } : {}),
      };
      player.selectPlayback(selection);
    }

    setPendingHeard(tracks ?? null);
  }
  const allTracks = model?.tracks.map(track => track.track) ?? [];
  const heardSet = heard ? new Set(heard) : null;
  const mute = (track: number) =>
    hear(
      heardSet
        ? heardSet.has(track)
          ? heard!.filter(each => each !== track)
          : [...heard!, track]
        : allTracks.filter(each => each !== track),
    );
  const solo = (track: number) => hear(heardSet && heard!.length === 1 && heard![0] === track ? allTracks : [track]);

  function toggleExpanded(track: number) {
    const next = new Set(shown);
    if (next.has(track)) {
      next.delete(track);
    } else {
      next.add(track);
    }
    setExpanded(next);
    setChosen(true);
  }

  const selectedNotes = model ? [...props.selected].map(index => model.score.notes[index]!).filter(Boolean) : [];
  const selectedLines = [
    ...new Set(
      [...props.selected].flatMap(index => {
        const note = model?.score.notes[index];
        if (!note) {
          return [];
        }

        const line =
          note.ghost || note.edited
            ? (props.editing?.info(index)?.line ?? props.toLine(note.line))
            : props.toLine(note.line);
        return line ? [line] : [];
      }),
    ),
  ].sort((a, b) => a - b);
  const flags = model ? flagsOf(model, left, zoom, width) : [];
  const loop = model?.loop ?? null;
  const hasNotes = Boolean(model?.score.notes.length);

  // The lanes get the flag row's room while Global tracks are hidden. They
  // get it too when there are no flags.
  const flagless = !globalOpen || (!loop && !flags.length && !model?.score.holds);

  // The grid only applies where notes and events can be edited. That's in
  // open lanes and in the Song lane.
  const snaps = shown.size > 0 || events.globalHeight > 0;
  return {
    status,
    model,
    gestures,
    grid,
    setGrid,
    step,
    root,
    lanesScroller,
    body,
    rulerCanvas,
    navigatorCanvas,
    playhead,
    readout,
    marquee,
    tooltip,
    canvases,
    leds,
    playback,
    live,
    size,
    narrow,
    headerWidth,
    width,
    scale,
    setPps,
    zoom,
    fitted,
    setScroll,
    maxScroll,
    left,
    zoomBy,
    range,
    setRange,
    cursor,
    follow,
    setFollow,
    audition,
    setAudition,
    coarse,
    events,
    rows,
    total,
    heard,
    current,
    playing,
    seekOrSet,
    togglePlay,
    pointer,
    timeAtX,
    hitNote,
    gestureContext,
    heardSet,
    mute,
    solo,
    toggleExpanded,
    selectedNotes,
    selectedLines,
    flags,
    hasNotes,
    flagless,
    snaps,
    globalOpen,
    setGlobalOpen,
    loop,
  };
}
