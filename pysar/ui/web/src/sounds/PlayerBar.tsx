import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { PlaybackIcon, RepeatIcon, SkipIcon, SmallCheckIcon } from "../icons";
import { SoundPlayer } from "./SoundPlayer";
import { ScrollingTitle } from "./ScrollingTitle";
import { PlaybackChoices } from "./PlaybackChoices";
import { formatPlaybackTime as time, keyboardSeek, playbackTimeline } from "./playerTime";
import type { ArchiveDocument, SoundRow, SoundStates } from "../../shared/archives";
import { SoundStateIcons, TrackCount } from "./soundStates";
import { SourceMark } from "./SourceMark";
import styles from "./PlayerBar.module.css";

/** The toolbar's player. Pressing the title reveals the sound in its list (onReveal) when this
    window has the archive (canReveal). */
export function PlayerBar({ player, onReveal, canReveal = () => true, archives = [], activeId = null }: {
  player: SoundPlayer; onReveal?(documentId: string, sound: SoundRow): void; canReveal?(documentId: string): boolean;
  /** The window's archives, to mark a sound playing from one that isn't in front */
  archives?: readonly ArchiveDocument[];
  activeId?: string | null;
}) {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const live = Boolean(state.selection.eventLive);
  const shown = !live && !state.selection.eventPreview && !state.error && state.documentId && state.sound && onReveal && canReveal(state.documentId)
    ? { documentId: state.documentId, sound: state.sound } : null;
  const reveal = shown ? () => onReveal!(shown.documentId, player.archiveSound() ?? shown.sound) : undefined;
  // Marked while it's from another archive than the one in front, live events included
  const source = state.documentId && state.documentId !== activeId && state.sound
    ? archives.find(archive => archive.id === state.documentId) : undefined;
  const [scrub, setScrub] = useState<{ sound: string; value: number; maximum: number } | null>(null);
  const sound = `${state.documentId}/${state.sound?.sound_id}/${state.selection.variation ?? ""}/${state.selection.eventPreview ?? state.selection.eventLive ?? ""}`;
  const activeScrub = scrub?.sound === sound && state.duration !== null ? scrub : null;
  const playing = state.status === "playing" || state.status === "loading";
  const liveFinished = live && !playing && state.status !== "paused";
  const timeline = playbackTimeline(activeScrub?.maximum ?? state.duration, activeScrub?.value ?? state.position);
  const maximum = timeline.duration ?? 0;
  const position = timeline.position;
  const preparing = (state.status === "loading" || state.timing) && timeline.duration === null;
  const seekable = !live && Boolean(state.sound) && maximum > 0 && state.status !== "error";
  // Why the sound is empty (SoundRow.empty). Nothing to play or time.
  const empty = !state.error && state.sound?.empty ? state.sound.empty : null;
  const silent = Boolean(empty) && !playing && state.status !== "paused";
  const unknownTotal = live ? "Live" : preparing ? "…" : state.sound && state.status !== "error" && !empty ? "Unknown" : "–:––";
  // The sound holds its last notes until the game stops it. Its length is one pass through
  // that loop. Loop off plays one pass and Loop on keeps holding.
  const holds = Boolean(state.loop?.holds) && timeline.duration !== null && !state.error;
  // When pysar_core can't find the end it plays until stopped, or ten minutes with Loop off.
  const unknownDescription = live ? ", live event; seeking is unavailable" : !playing && state.status !== "paused" ? ", duration unknown"
    : `, duration unknown: it plays until stopped${state.looping ? "" : ", ten minutes at most"}`;
  const positionDescription = `${time(position)}${timeline.duration === null ? preparing ? ", preparing playback" : unknownDescription : ` of ${time(timeline.duration)}`}` +
    (holds ? ". It holds its last notes until the game stops it: this is one time through" : "");
  // The list's state icons (soundStates.tsx), updated with what playback found out.
  const states: SoundStates = state.error || !state.sound ? {} : { ...state.sound.states };
  if (empty) states.empty = empty;
  else delete states.empty;
  if (holds) {
    states.holds = "Its length here is one time through them: Loop off plays that and lets go, Loop holds them";
    delete states.loops;
  }
  // Slider position not yet seeked to, tagged with the sound it was moved for.
  const pending = useRef<{ sound: string; value: number } | null>(null);
  const currentSound = useRef(sound);
  currentSound.current = sound;
  const slider = useRef<HTMLInputElement>(null);
  function move(value: number) {
    pending.current = { sound, value };
    setScrub({ sound, value, maximum });
  }
  // Seek once per move. Release, a key and leaving the slider can all end the same move.
  function commit() {
    const moved = pending.current;
    pending.current = null;
    setScrub(null);
    if (moved && moved.sound === currentSound.current) player.seek(moved.value);
  }
  const latestCommit = useRef(commit);
  latestCommit.current = commit;
  // Commit on the native "change" event. Every engine fires it for a track click, the end of a
  // drag and a release on the thumb. WebKit tracks the mouse on sliders itself and doesn't always
  // deliver pointerup. Waiting for pointerup left the thumb frozen where it was clicked.
  useEffect(() => {
    const element = slider.current;
    if (!element) return;
    const onRelease = () => latestCommit.current();
    element.addEventListener("change", onRelease);
    return () => element.removeEventListener("change", onRelease);
  }, []);
  return <div className={styles.player} role="group" aria-label="Sound player" data-active={Boolean(state.sound)}>
    <div className={styles.transport}>
      <button className={styles.skip} type="button" aria-label="Previous sound" title="Previous sound" disabled={!player.canSkip(-1)} onClick={() => { void player.skip(-1); }}>
        <SkipIcon previous />
      </button>
      <button className={styles.play} type="button" aria-label={playing ? "Pause playback" : "Play sound"} title={liveFinished ? "Use Play live in Events to start again" : silent ? empty! : playing ? "Pause" : "Play"}
        disabled={!state.sound || state.locatingStream || silent || liveFinished} onClick={() => player.toggle()}>
        <PlaybackIcon pause={playing} />
      </button>
      <button className={styles.skip} type="button" aria-label="Next sound" title="Next sound" disabled={!player.canSkip(1)} onClick={() => { void player.skip(1); }}>
        <SkipIcon />
      </button>
    </div>
    <div className={styles.track}>
      <div className={styles.caption}>
        {source && <SourceMark archive={source} onShow={reveal} />}
        <span className={styles.heading}>
          <ScrollingTitle text={state.error ? state.unsupported ? state.error : `Could not play: ${state.error}` : state.sound?.name ?? "Select a sound."}
            title={state.error || state.sound?.name} alert={Boolean(state.error) && !state.unsupported}
            onActivate={reveal} hint="Show in list" />
          <TrackCount row={state.error ? null : state.sound} className={styles.tracks} />
        </span>
        {/* State words slide out leftward over the title, not over the time */}
        <SoundStateIcons row={{ states, empty }} size={12} className={styles.states} reveal="start" />
        <span className={styles.time} title={positionDescription}>{time(position)}<span> / {timeline.duration === null ? unknownTotal : time(timeline.duration)}</span></span>
      </div>
      <div className={styles.timeline}>
        <div className={styles.seek} style={{ "--played": `${timeline.progress ?? 0}%` } as CSSProperties} data-disabled={!seekable} aria-busy={preparing}>
          <div className={styles.rail} aria-hidden="true"><span /></div>
          {/* React's onChange also fires on the native change (the commit), so moves use onInput */}
          <input ref={slider} type="range" aria-label="Playback position" aria-valuetext={positionDescription}
            min={0} max={maximum > 0 ? maximum : 1} step="any" value={timeline.duration === null ? 0 : position} disabled={!seekable}
            onInput={event => move(Number(event.currentTarget.value))}
            onChange={() => {}}
            onPointerUp={() => commit()}
            onKeyDown={event => {
              const target = keyboardSeek(event.key, position, maximum, event.shiftKey);
              if (target === null || event.altKey || event.ctrlKey || event.metaKey) return;
              event.preventDefault();
              move(target);
            }}
            onKeyUp={event => { if (keyboardSeek(event.key, position, maximum) !== null) commit(); }}
            onBlur={() => commit()}
            onPointerCancel={() => { pending.current = null; setScrub(null); }} />
        </div>
        <div className={styles.modes}>
          <button type="button" className={styles.loop} aria-label="Loop sound" aria-pressed={state.looping} disabled={live}
            title={state.looping ? "Disable looping" : "Enable looping"}
            onClick={() => player.setLoop(!state.looping)}>
            <RepeatIcon />
          </button>
          <label className={styles.autoplay} title="Play the next sound automatically. Follows the list you started from and stops at its end.">
            <input type="checkbox" checked={state.autoplay} onChange={event => player.setAutoplay(event.target.checked)} />
            <SmallCheckIcon />
            <span>Autoplay</span>
          </label>
          <PlaybackChoices player={player} state={state} />
        </div>
      </div>
    </div>
  </div>;
}
