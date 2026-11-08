import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { ArchiveDocument, SoundRow } from "../../shared/archives";
import { errorMessage, plural } from "../common";
import { LoopIcon } from "../icons";
import type { SequenceDetails, SequenceOverview } from "../../shared/sequences";
import type { SoundPlayer } from "../sounds/SoundPlayer";
import { formatPlaybackTime as time } from "../sounds/playerTime";
import { useSeekBar } from "../sounds/useSeekBar";
import { askHost } from "./askHost";
import { saneOverview } from "./overviewModel";
import { CHANGES, byNumber, reservedOf, trackHint, trackStyle } from "./sequenceFacts";
import view from "../sounds/StreamView.module.css";
import seq from "./SequenceView.module.css";

// The sequence inspector's timeline: tracks over time as a seek bar, the ruler and the facts row.

const percent = (part: number) => `${Math.min(100, Math.max(0, part * 100))}%`;
// Same delay the details request uses.
const SETTLE_MS = 80;

export interface OverviewState {
  status: "pending" | "ready" | "missing";
  value: SequenceOverview | null;
  /** The host's reason for a missing overview, if any. */
  error: string;
  /** Re-requested after an edit. value is still the previous overview. */
  stale: boolean;
}

/** Fetches the sound's overview separately from its details because the host needs time to compute it.

    Refetched after every archive edit since a start label or bank change affects it. The previous
    overview stays shown until the new one arrives. */
export function useSequenceOverview(archive: ArchiveDocument, sound: SoundRow): OverviewState {
  const [state, setState] = useState<OverviewState>({ status: "pending", value: null, error: "", stale: false });
  useEffect(() => {
    setState(previous => previous.value ? { ...previous, stale: true } : previous);
    const settle = (next: Omit<OverviewState, "stale">) => setState({ ...next, stale: false });
    return askHost(() => window.desktop.getSequenceOverview(archive.id, sound.sound_id), SETTLE_MS, result => {
      if (!result) settle({ status: "missing", value: null, error: "" });
      else if ("error" in result) settle({ status: "missing", value: null, error: result.error });
      else settle({ status: "ready", value: saneOverview(result), error: "" });
    }, reason => settle({ status: "missing", value: null, error: errorMessage(reason) }));
  }, [archive.id, archive.editRevision, sound.sound_id]);
  return state;
}

/** Seconds the score spans: the sound's length, or the last note's end if it has no length. */
function scaleOf(overview: SequenceOverview): number {
  if (overview.seconds !== null && overview.seconds > 0) return overview.seconds;
  return Math.max(0, overview.loop?.end ?? 0, ...overview.tracks.flatMap(track => track.spans.map(span => span[1])));
}

/** The loop to shade. None for a sound that holds its last notes, since that loop is the waves'. */
const loopOf = (overview: SequenceOverview) =>
  !overview.holds && overview.loop && overview.loop.end > overview.loop.start ? overview.loop : null;
/** Where the score stops short of the end because the host's pass timed out. */
function cutOf(overview: SequenceOverview): number | null {
  const cut = overview.cut ?? null;
  return cut !== null && cut < scaleOf(overview) - 0.5 ? cut : null;
}
const scoreHeight = (tracks: number) => Math.min(100, Math.max(48, 14 + tracks * 8));

/** The inspector's main timeline: a shimmer while loading, then the score or why there's none. */
export function Timeline({ archive, sound, player, details, overview, focus, onFocus }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; details: SequenceDetails; overview: OverviewState;
  focus: number | null; onFocus(track: number | null): void;
}) {
  if (details.empty) return <Silence reason={details.empty} />;
  // Size the shimmer like the likely score: one lane per reserved track.
  if (overview.status === "pending") return <div className={seq.timeline} role="status" aria-label="Loading…" data-pending
    style={{ height: scoreHeight(reservedOf(details).length || 8) }} />;
  const value = overview.value;
  if (!value) {
    const why = overview.error || details.error || "Couldn't generate timeline.";
    return <div className={seq.timeline} role="img" aria-label={`No timeline: ${why}`} data-note title={why}><span className={seq.caption}>No timeline</span></div>;
  }
  if (!value.tracks.length || !(scaleOf(value) > 0)) return <Silence reason="No notes from the start label." />;
  return <Score archive={archive} sound={sound} player={player} overview={value} stale={overview.stale} focus={focus} onFocus={onFocus} />;
}

/** One lane per track with its notes as bars, fainter the quieter. Works as a seek bar like the waveform.

    While playing, the heard part is in color and the rest gray. Dots at the playhead mark
    tracks holding a note. Hovering a lane highlights its track here and in the instrument list. */
function Score({ archive, sound, player, overview, stale, focus, onFocus }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; overview: SequenceOverview; stale: boolean;
  focus: number | null; onFocus(track: number | null): void;
}) {
  const scale = scaleOf(overview);
  // The playhead uses the score's own timing. The player's can differ slightly.
  const { state, playing, shown, scrubbing, props } = useSeekBar({ documentId: archive.id, sound, player, duration: scale, scale });
  const tracks = useMemo(() => byNumber(overview), [overview]);
  const height = scoreHeight(tracks.length);
  const bar = Math.min(8, Math.max(2, Math.round((height - 14) / tracks.length * 1.2) / 2));
  const cut = cutOf(overview);
  // Notes reaching this edge are drawn as running on: held until the game stops them, or cut off by the pass.
  const edge = cut ?? (overview.holds ? scale : null);
  // Memoized: rendered twice (heard and ahead) and the player state re-renders many times a second.
  const lanes = useMemo(() => tracks.map(track => <div key={track.track} className={seq.lane} data-track={track.track}
    data-hot={focus === track.track || undefined} title={trackHint(track)}
    style={{ ...trackStyle(track.track), "--level": 0.4 + 0.6 * Math.min(1, Math.max(0, track.level)) } as CSSProperties}>
    {track.spans.map(([from, to], index) => <span key={index} style={{ left: percent(from / scale), width: percent((to - from) / scale) }}
      data-held={edge !== null && to >= edge - 0.001 || undefined} />)}
  </div>), [tracks, scale, focus, edge]);
  const held = playing && shown !== null ? new Set(state.noteTracks.filter(each => /[1-9a-f]/i.test(each.keys)).map(each => each.track)) : null;
  const loop = loopOf(overview);
  const label = `${plural(tracks.length, "track")} over ${time(scale)}${loop ? `, looping from ${time(loop.start)} to ${time(loop.end)}` : ""}`
    + (cut !== null ? `, drawn up to ${time(cut)}` : "");
  return <div className={seq.timeline} data-seekable data-scrubbing={scrubbing || undefined} data-stale={stale || undefined}
    style={{ height, "--lanes": tracks.length, "--bar": `${bar}px` } as CSSProperties} {...props}
    onPointerOver={event => {
      if (scrubbing) return;
      const lane = (event.target as HTMLElement).closest<HTMLElement>("[data-track]");
      onFocus(lane ? Number(lane.dataset.track) : null);
    }}
    onPointerLeave={() => onFocus(null)}>
    <span className={seq.hidden}>{label}</span>
    {loop && <div className={seq.loop} style={{ left: percent(loop.start / scale), width: percent((loop.end - loop.start) / scale) }} />}
    <div className={seq.lanes} data-ahead={shown !== null || undefined} data-focus={focus !== null || undefined}>{lanes}</div>
    {shown !== null && <div className={seq.lanes} data-heard data-focus={focus !== null || undefined} aria-hidden="true"
      style={{ clipPath: `inset(0 ${(1 - shown) * 100}% 0 0)` }}>{lanes}</div>}
    {cut !== null && <div className={seq.cut} style={{ left: percent(cut / scale) }}
      title={`What it plays after ${time(cut)} takes too long to work out, so the score stops there`} />}
    {shown !== null && <div className={seq.playhead} style={{ left: percent(shown) }} />}
    {held && <div className={seq.held} style={{ left: percent(shown!) }} aria-hidden="true">
      {tracks.map(track => <span key={track.track} data-on={held.has(track.track) || undefined} style={trackStyle(track.track)} />)}
    </div>}
  </div>;
}

/** An empty staff with a rest for a sound that plays nothing. The reason is in the hover hint. */
function Silence({ reason }: { reason: string }) {
  return <div className={seq.timeline} role="img" aria-label={`Plays nothing: ${reason}`} data-silent title={reason}>
    <span className={seq.staff} aria-hidden="true"><span /><span /><span /><span /><span /></span>
    <span className={seq.rest} aria-hidden="true" />
    <span className={seq.caption}>No notes</span>
  </div>;
}

/** Ruler under the score: start, loop start, cut and end times. */
export function TimeRuler({ overview }: { overview: SequenceOverview }) {
  const scale = scaleOf(overview);
  if (!(scale > 0) || !overview.tracks.length) return null;
  const repeats = loopOf(overview);
  const loop = repeats && repeats.start / scale;
  const cut = cutOf(overview);
  const stop = cut !== null ? cut / scale : null;
  // Label the loop start and cut only away from the ends and from each other.
  const room = (part: number | null): part is number => part !== null && part > 0.14 && part < 0.86;
  const named = room(loop);
  return <div className={view.ruler} aria-hidden="true">
    <span>0:00</span>
    {named && <span className={view.loopMark} style={{ left: percent(loop) }}>{time(repeats!.start)}</span>}
    {room(stop) && !(named && Math.abs(stop - loop) < 0.28) && <span className={seq.cutMark} style={{ left: percent(stop) }}>{time(cut!)}</span>}
    <span>{time(scale)}</span>
  </div>;
}

/** Facts row: length, loop or hold, tempo, tracks, notes and commands. Shimmers until the overview arrives. */
export function Facts({ archive, sound, player, details, overview }: {
  archive: ArchiveDocument; sound: SoundRow; player: SoundPlayer; details: SequenceDetails; overview: OverviewState;
}) {
  const value = overview.value;
  // Show a length the host already knows (like the Finder's timing) before the overview arrives.
  useSyncExternalStore(player.subscribe, player.getSnapshot, player.getSnapshot);
  const known = player.knownDuration(archive.id, sound.sound_id);
  if (details.empty || (overview.status !== "pending" && !value?.tracks.length)) return null;
  const wait = <span className={seq.skeleton} />;
  const loop = value?.loop ?? null;
  const tempos = value?.tempo.map(each => Math.round(each.bpm)) ?? [];
  const low = Math.min(...tempos), high = Math.max(...tempos);
  const notes = value?.tracks.reduce((sum, track) => sum + track.notes, 0) ?? 0;
  const sounding = value?.tracks.filter(track => track.notes > 0).length ?? 0;
  const reserved = reservedOf(details).length;
  const cut = value ? cutOf(value) : null;
  // Leave out an SSAR's command count. It covers all of its sounds.
  const commands = details.file?.kind === "SSAR" ? "" : ` · ${plural(details.commandCount, "command")}`;
  return <>
    <dl className={view.facts} data-stale={overview.stale || undefined}>
      <div title={value && value.seconds === null ? "It doesn't end by itself, and can't be timed" : "How long it plays, once through"}>
        <dt>Length</dt><dd>{known !== null ? time(known) : !value ? wait : value.seconds === null ? "Unknown" : time(value.seconds)}</dd>
      </div>
      <div title={value?.holds ? `Its last notes hold until the game stops the sound${loop ? `, their waves looping from ${time(loop.start)} to ${time(loop.end)}` : ""}`
        : loop ? `Plays again from ${time(loop.start)} when it gets to ${time(loop.end)}, until the game stops it` : undefined}>
        <dt><LoopIcon />Loop</dt><dd>{!value ? wait : value.holds ? "Holds" : loop ? `${time(loop.start)} – ${time(loop.end)}` : "None"}</dd>
      </div>
      <div title={value && value.tempo.length > 1 ? ["Tempo changes", ...value.tempo.slice(0, CHANGES).map(each => `${time(each.at)}  ${Math.round(each.bpm)} BPM`),
        ...value.tempo.length > CHANGES ? [`And ${value.tempo.length - CHANGES} more`] : []].join("\n") : undefined}>
        <dt>Tempo</dt><dd>{!value ? wait : !tempos.length ? "None" : low === high ? `${low} BPM` : `${low}–${high} BPM`}</dd>
      </div>
      <div title={value ? `${plural(value.tracks.length, "track")} ${value.tracks.length === 1 ? "runs" : "run"}`
        + `${sounding < value.tracks.length ? `, ${sounding} of them playing notes` : ""}; the sound reserves ${plural(reserved, "track")}` : undefined}>
        <dt>Tracks</dt><dd>{!value ? wait : value.tracks.length}</dd>
      </div>
    </dl>
    <p className={view.samples} title={`The notes it plays from where it starts${cut !== null ? ` up to ${time(cut)}` : ""}${commands ? ", and the commands of its whole file" : ""}`}>
      {value ? `${cut !== null ? `Up to ${time(cut)}: ` : ""}${plural(notes, "note")}${commands}` : " "}</p>
  </>;
}
