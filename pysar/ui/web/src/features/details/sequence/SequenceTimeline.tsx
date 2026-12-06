// The top of a sequence's Details: the tracks over time as a seek bar, the
// ruler and the facts row.

import { type CSSProperties, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ArchiveDocument, SoundRow } from "../../../../shared/archives";
import type { SequenceDetails, SequenceOverview } from "../../../../shared/sequences";
import { errorMessage } from "../../../core/common";
import { askHost } from "../../../core/useHostFetch";
import view from "../../../ui/details/Details.module.css";
import { formatPlaybackTime as time } from "../../player/playerTime";
import type { SoundPlayer } from "../../player/SoundPlayer";
import { useSeekBar } from "../../player/useSeekBar";
import { byNumber, CHANGES, reservedOf, trackHint, trackStyle } from "../../sequenceEditor/sequenceFacts";
import { getSequenceOverview } from "../detailsHost";
import {
  cutTitle,
  ENDLESS,
  holdsTitle,
  LENGTH,
  loopRange,
  loopTitle,
  moreTempos,
  NO_NOTES,
  NO_TIMELINE,
  noTimeline,
  playsNothing,
  timelineLabel,
  tracksTitle,
} from "./inspectorWords";
import { saneOverview } from "./overviewModel";
import seq from "./SequenceView.module.css";

const percent = (part: number) => `${Math.min(100, Math.max(0, part * 100))}%`;

// Match useSoundDetails's debounce before requesting the sequence overview.
const SETTLE_MS = 80;

/** The sequence's overview from the host and the state of its request. */
export interface OverviewState {
  status: "pending" | "ready" | "missing";
  value: SequenceOverview | null;

  /** The host's reason for a missing overview, if any. */
  error: string;

  /** True while the overview after an edit loads. value is the one before. */
  stale: boolean;
}

/**
 * Fetches the sound's overview separately from its details because the host
 * needs time to compute it.
 *
 * Refetched after every archive edit since a start label or bank change affects
 * it. The previous overview stays shown until the new one arrives.
 */
export function useSequenceOverview(archive: ArchiveDocument, sound: SoundRow, variation?: string): OverviewState {
  const [state, setState] = useState<OverviewState>({ status: "pending", value: null, error: "", stale: false });
  useEffect(() => {
    setState(previous => (previous.value ? { ...previous, stale: true } : previous));
    const settle = (next: Omit<OverviewState, "stale">) => setState({ ...next, stale: false });
    return askHost(
      () => getSequenceOverview(archive.id, sound.sound_id, variation),
      SETTLE_MS,
      result => {
        if (!result) {
          settle({ status: "missing", value: null, error: "" });
        } else if ("error" in result) {
          settle({ status: "missing", value: null, error: result.error });
        } else {
          settle({ status: "ready", value: saneOverview(result), error: "" });
        }
      },
      reason => settle({ status: "missing", value: null, error: errorMessage(reason) }),
    );
  }, [archive.id, archive.editRevision, sound.sound_id, variation]);
  return state;
}

/**
 * Return the timeline length in seconds. Use the known sound length when
 * positive. Otherwise use the latest note or loop end, or zero if neither
 * exists.
 */
function scaleOf(overview: SequenceOverview): number {
  if (overview.seconds !== null && overview.seconds > 0) {
    return overview.seconds;
  }

  return Math.max(0, overview.loop?.end ?? 0, ...overview.tracks.flatMap(track => track.spans.map(span => span[1])));
}

/**
 * The loop to shade, or null. A sound that holds its last notes shades none.
 * Its loop is then the loop of the held waves.
 */
const loopOf = (overview: SequenceOverview) =>
  !overview.holds && overview.loop && overview.loop.end > overview.loop.start ? overview.loop : null;

/** Where the score stops short of the end because the host's pass timed out. */
function cutOf(overview: SequenceOverview): number | null {
  const cut = overview.cut ?? null;
  return cut !== null && cut < scaleOf(overview) - 0.5 ? cut : null;
}
const scoreHeight = (tracks: number) => Math.min(100, Math.max(48, 14 + tracks * 8));

/**
 * The timeline at the top of a sequence's Details: a shimmer while loading,
 * then the score or why there's none.
 */
export function Timeline({
  archive,
  sound,
  player,
  details,
  overview,
  focus,
  onFocus,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  details: SequenceDetails;
  overview: OverviewState;
  focus: number | null;
  onFocus(track: number | null): void;
}) {
  if (details.empty) {
    return <Silence reason={details.empty} />;
  }

  // Size the shimmer like the likely score: one lane per reserved track.
  if (overview.status === "pending") {
    return (
      <div
        className={seq.timeline}
        role="status"
        aria-label="Loading…"
        data-pending
        style={{ height: scoreHeight(reservedOf(details).length || 8) }}
      />
    );
  }
  const value = overview.value;
  if (!value) {
    const why = overview.error || details.error || NO_TIMELINE;
    return (
      <div className={seq.timeline} role="img" aria-label={noTimeline(why)} data-note title={why}>
        <span className={seq.caption}>No timeline</span>
      </div>
    );
  }
  if (!value.tracks.length || !(scaleOf(value) > 0)) {
    return <Silence reason={NO_NOTES} />;
  }

  return (
    <Score
      archive={archive}
      sound={sound}
      player={player}
      overview={value}
      stale={overview.stale}
      focus={focus}
      onFocus={onFocus}
    />
  );
}

/**
 * One lane per track with its notes as bars, fainter the quieter. Works as a
 * seek bar like the waveform.
 *
 * While playing, the heard part is in color and the rest gray. Dots at the
 * playhead mark tracks holding a note. Hovering a lane highlights its track
 * here and in the instrument list.
 */
function Score({
  archive,
  sound,
  player,
  overview,
  stale,
  focus,
  onFocus,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  overview: SequenceOverview;
  stale: boolean;
  focus: number | null;
  onFocus(track: number | null): void;
}) {
  const scale = scaleOf(overview);

  // The playhead uses the score's own timing. The player's can differ slightly.
  const { state, playing, shown, scrubbing, props } = useSeekBar({
    documentId: archive.id,
    sound,
    player,
    duration: scale,
    scale,
  });
  const tracks = useMemo(() => byNumber(overview), [overview]);
  const height = scoreHeight(tracks.length);
  const bar = Math.min(8, Math.max(2, Math.round(((height - 14) / tracks.length) * 1.2) / 2));
  const cut = cutOf(overview);

  // Notes that reach this edge are drawn as running on. Either the sound holds
  // them until the game stops them, or the host's pass timed out there.
  const edge = cut ?? (overview.holds ? scale : null);

  // Memoized: rendered twice (heard and ahead) and the player state re-renders
  // many times a second.
  const lanes = useMemo(
    () =>
      tracks.map(track => (
        <div
          key={track.track}
          className={seq.lane}
          data-track={track.track}
          data-hot={focus === track.track || undefined}
          title={trackHint(track)}
          style={
            {
              ...trackStyle(track.track),
              "--level": 0.4 + 0.6 * Math.min(1, Math.max(0, track.level)),
            } as CSSProperties
          }
        >
          {track.spans.map(([from, to], index) => (
            <span
              key={index}
              style={{
                left: percent(from / scale),
                width: percent((to - from) / scale),
              }}
              data-held={(edge !== null && to >= edge - 0.001) || undefined}
            />
          ))}
        </div>
      )),
    [tracks, scale, focus, edge],
  );
  const held =
    playing && shown !== null
      ? new Set(state.noteTracks.filter(each => /[1-9a-f]/i.test(each.keys)).map(each => each.track))
      : null;
  const loop = loopOf(overview);
  const label = timelineLabel(
    tracks.length,
    time(scale),
    loop && { start: time(loop.start), end: time(loop.end) },
    cut !== null ? time(cut) : null,
  );
  return (
    <div
      className={seq.timeline}
      data-seekable
      data-scrubbing={scrubbing || undefined}
      data-stale={stale || undefined}
      style={{ height, "--lanes": tracks.length, "--bar": `${bar}px` } as CSSProperties}
      {...props}
      onPointerOver={event => {
        if (scrubbing) {
          return;
        }

        const lane = (event.target as HTMLElement).closest<HTMLElement>("[data-track]");
        onFocus(lane ? Number(lane.dataset.track) : null);
      }}
      onPointerLeave={() => onFocus(null)}
    >
      <span className={seq.hidden}>{label}</span>
      {loop && (
        <div
          className={seq.loop}
          style={{
            left: percent(loop.start / scale),
            width: percent((loop.end - loop.start) / scale),
          }}
        />
      )}
      <div className={seq.lanes} data-ahead={shown !== null || undefined} data-focus={focus !== null || undefined}>
        {lanes}
      </div>
      {shown !== null && (
        <div
          className={seq.lanes}
          data-heard
          data-focus={focus !== null || undefined}
          aria-hidden="true"
          style={{ clipPath: `inset(0 ${(1 - shown) * 100}% 0 0)` }}
        >
          {lanes}
        </div>
      )}
      {cut !== null && <div className={seq.cut} style={{ left: percent(cut / scale) }} title={cutTitle(time(cut))} />}
      {shown !== null && <div className={seq.playhead} style={{ left: percent(shown) }} />}
      {held && (
        <div className={seq.held} style={{ left: percent(shown!) }} aria-hidden="true">
          {tracks.map(track => (
            <span key={track.track} data-on={held.has(track.track) || undefined} style={trackStyle(track.track)} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * An empty staff with a rest for a sound that plays nothing. The reason is in
 * the hover hint.
 */
function Silence({ reason }: { reason: string }) {
  return (
    <div className={seq.timeline} role="img" aria-label={playsNothing(reason)} data-silent title={reason}>
      <span className={seq.staff} aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
      </span>
      <span className={seq.rest} aria-hidden="true" />
      <span className={seq.caption}>No notes</span>
    </div>
  );
}

/** Ruler under the score: start, loop start, cut and end times. */
export function TimeRuler({ overview }: { overview: SequenceOverview }) {
  const scale = scaleOf(overview);
  if (!(scale > 0) || !overview.tracks.length) {
    return null;
  }

  const repeats = loopOf(overview);
  const loop = repeats && repeats.start / scale;
  const cut = cutOf(overview);
  const stop = cut !== null ? cut / scale : null;

  // Label the loop start and cut only away from the ends and from each other.
  const room = (part: number | null): part is number => part !== null && part > 0.14 && part < 0.86;
  const named = room(loop);
  return (
    <div className={view.ruler} aria-hidden="true">
      <span>0:00</span>
      {named && (
        <span className={view.loopMark} style={{ left: percent(loop) }}>
          {time(repeats!.start)}
        </span>
      )}
      {room(stop) && !(named && Math.abs(stop - loop) < 0.28) && (
        <span
          className={seq.cutMark}
          style={{
            left: percent(stop),
          }}
        >
          {time(cut!)}
        </span>
      )}
      <span>{time(scale)}</span>
    </div>
  );
}

/**
 * Show length, loop, tempo and track count. Display placeholders until the
 * overview arrives.
 */
export function Facts({
  archive,
  sound,
  player,
  details,
  overview,
}: {
  archive: ArchiveDocument;
  sound: SoundRow;
  player: SoundPlayer;
  details: SequenceDetails;
  overview: OverviewState;
}) {
  const value = overview.value;

  // Show a length the host already knows (like the Finder's timing) before the
  // overview arrives.
  useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const known = player.knownDuration(archive.id, sound.sound_id);
  if (details.empty || (overview.status !== "pending" && !value?.tracks.length)) {
    return null;
  }

  const wait = <span className={seq.skeleton} />;
  const loop = value?.loop ?? null;
  const tempos = value?.tempo.map(each => Math.round(each.bpm)) ?? [];
  const low = Math.min(...tempos);
  const high = Math.max(...tempos);
  const sounding = value?.tracks.filter(track => track.notes > 0).length ?? 0;
  const reserved = reservedOf(details).length;

  return (
    <dl className={view.facts} data-stale={overview.stale || undefined}>
      <div title={value && value.seconds === null ? ENDLESS : LENGTH}>
        <dt>Length</dt>
        <dd>
          {known !== null ? time(known) : !value ? wait : value.seconds === null ? "Unknown" : time(value.seconds)}
        </dd>
      </div>
      <div
        title={
          value?.holds
            ? holdsTitle(loop && { start: time(loop.start), end: time(loop.end) })
            : loop
              ? loopTitle(time(loop.start), time(loop.end))
              : undefined
        }
      >
        <dt>Loop</dt>
        <dd>{!value ? wait : value.holds ? "Holds" : loop ? loopRange(time(loop.start), time(loop.end)) : "None"}</dd>
      </div>
      <div
        title={
          value && value.tempo.length > 1
            ? [
                "Tempo changes",
                ...value.tempo.slice(0, CHANGES).map(each => `${time(each.at)}  ${Math.round(each.bpm)} BPM`),
                ...(value.tempo.length > CHANGES ? [moreTempos(value.tempo.length - CHANGES)] : []),
              ].join("\n")
            : undefined
        }
      >
        <dt>Tempo</dt>
        <dd>{!value ? wait : !tempos.length ? "None" : low === high ? `${low} BPM` : `${low}–${high} BPM`}</dd>
      </div>
      <div title={value ? tracksTitle(value.tracks.length, sounding, reserved) : undefined}>
        <dt>Tracks</dt>
        <dd>{!value ? wait : value.tracks.length}</dd>
      </div>
    </dl>
  );
}
