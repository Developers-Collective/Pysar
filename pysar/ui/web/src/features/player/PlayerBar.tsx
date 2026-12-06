import { useSyncExternalStore } from "react";
import type { ArchiveDocument, SoundRow, SoundStates } from "../../../shared/archives";
import { HeadphonesIcon, PlaybackIcon, RepeatIcon, SkipIcon, SmallCheckIcon } from "../../ui/icons";
import { type MissingFileText, missingFileText } from "../missingFiles/missingFiles";
import { SourceMark } from "../soundList/SourceMark";
import { SoundStateIcons, TrackCount } from "../soundList/soundStates";
import { PlaybackChoices } from "./PlaybackChoices";
import styles from "./PlayerBar.module.css";
import { PositionSlider, usePositionScrub } from "./PositionSlider";
import { formatPlaybackTime, type PlaybackTimeline } from "./playerTime";
import type { PlayerState } from "./playerTypes";
import {
  AUTOPLAY_TITLE,
  couldntPlay,
  findLabel,
  HOLDS_LENGTH,
  LIVE_FINISHED,
  missingTitle,
  PLAY_ON_SELECT_TITLE,
  positionText,
} from "./playerWords";
import { ScrollingTitle } from "./ScrollingTitle";
import type { SoundPlayer } from "./SoundPlayer";

interface PlayerBarProps {
  player: SoundPlayer;

  /**
   * Pass true where the player floats over the bottom of a view instead of
   * sitting in the toolbar. It then fills its container and opens its popups
   * upward.
   */
  floating?: boolean;

  /**
   * A place before the time for a view's own readout, like where the
   * sequence editor's score is in bars. Leave it out for none.
   */
  display?(element: HTMLElement | null): void;

  /** Show the sound in its list. Pressing the title calls it. */
  onReveal?(documentId: string, sound: SoundRow): void;

  /** Whether this window has the archive and onReveal can show the sound. */
  canReveal?(documentId: string): boolean;

  /** The window's archives. A sound from a background tab shows its game. */
  archives?: readonly ArchiveDocument[];
  activeId?: string | null;
}

/** The player and its state, as each part of the bar takes them. */
interface PlayerPartProps {
  player: SoundPlayer;
  state: PlayerState;
}

interface PlayerTitleProps extends PlayerPartProps {
  /** Show the sound in its list, or undefined while it can't be shown. */
  reveal?(): void;
}

interface PlayerCaptionProps extends PlayerTitleProps {
  timeline: PlaybackTimeline;
  preparing: boolean;

  /** The position in words, for the time's tooltip. */
  description: string;

  /** The archive of a sound that plays from a background tab. */
  source?: ArchiveDocument;
  display?(element: HTMLElement | null): void;
}

/**
 * The window's player: the transport buttons, the held sound's title and
 * time, the position slider and the playback modes.
 */
export function PlayerBar({
  player,
  onReveal,
  canReveal = () => true,
  archives = [],
  activeId = null,
  display,
  floating = false,
}: PlayerBarProps) {
  const state = useSyncExternalStore(player.subscribe, player.getSnapshot);
  const scrub = usePositionScrub(player, state);
  const { timeline } = scrub;
  const { documentId, sound, selection } = state;

  const live = Boolean(selection.eventLive);
  const preparing = (state.status === "loading" || state.timing) && timeline.duration === null;
  const seekable = !live && Boolean(sound) && (timeline.duration ?? 0) > 0 && state.status !== "error";
  const description = positionText(state, timeline);

  // Pressing the title shows the sound in its list. Events have no row there.
  const listed = !live && !selection.eventPreview && !state.error;
  let reveal: (() => void) | undefined;
  if (listed && documentId && sound && onReveal && canReveal(documentId)) {
    reveal = () => onReveal(documentId, player.archiveSound() ?? sound);
  }

  // A sound that plays from a background tab shows the game of its archive.
  // Live events get the mark too.
  let source: ArchiveDocument | undefined;
  if (documentId && sound && documentId !== activeId) {
    source = archives.find(archive => archive.id === documentId);
  }

  return (
    <div
      className={styles.player}
      role="group"
      aria-label="Sound player"
      data-active={Boolean(sound)}
      data-floating={floating || undefined}
    >
      <PlayerTransport player={player} state={state} />
      <div className={styles.track}>
        <PlayerCaption
          player={player}
          state={state}
          timeline={timeline}
          preparing={preparing}
          description={description}
          source={source}
          reveal={reveal}
          display={display}
        />
        <div className={styles.timeline}>
          <PositionSlider scrub={scrub} seekable={seekable} preparing={preparing} description={description} />
          <PlayerModes player={player} state={state} />
        </div>
      </div>
    </div>
  );
}

/** Previous, Play or Pause, and Next. */
function PlayerTransport({ player, state }: PlayerPartProps) {
  const playing = state.status === "playing" || state.status === "loading";
  const stopped = !playing && state.status !== "paused";
  const liveFinished = Boolean(state.selection.eventLive) && stopped;
  const silentReason = stopped ? emptyReason(state) : null;

  let title = playing ? "Pause" : "Play";
  if (liveFinished) {
    title = LIVE_FINISHED;
  } else if (silentReason) {
    title = silentReason;
  }

  const disabled = !state.sound || state.locatingFile || Boolean(silentReason) || liveFinished;

  return (
    <div className={styles.transport}>
      <button
        className={styles.skip}
        type="button"
        aria-label="Previous sound"
        title="Previous sound"
        disabled={!player.canSkip(-1)}
        onClick={() => {
          void player.skip(-1);
        }}
      >
        <SkipIcon previous />
      </button>
      <button
        className={styles.play}
        type="button"
        aria-label={playing ? "Pause playback" : "Play sound"}
        title={title}
        disabled={disabled}
        onClick={() => player.toggle()}
      >
        <PlaybackIcon pause={playing} />
      </button>
      <button
        className={styles.skip}
        type="button"
        aria-label="Next sound"
        title="Next sound"
        disabled={!player.canSkip(1)}
        onClick={() => {
          void player.skip(1);
        }}
      >
        <SkipIcon />
      </button>
    </div>
  );
}

/** The held sound's title, its state icons and the time. */
function PlayerCaption({
  player,
  state,
  timeline,
  preparing,
  description,
  source,
  reveal,
  display,
}: PlayerCaptionProps) {
  const empty = emptyReason(state);
  const states = shownStates(state, timeline, empty);
  const length = timeline.duration;
  const total = length === null ? unknownTotal(state, preparing, empty) : formatPlaybackTime(length);

  return (
    <div className={styles.caption}>
      {source && <SourceMark archive={source} onShow={reveal} />}
      <PlayerTitle player={player} state={state} reveal={reveal} />
      {/* State words slide out leftward over the title, not over the time. */}
      <SoundStateIcons row={{ states, empty }} size={12} className={styles.states} reveal="start" />
      {display && <span ref={display} className={styles.display} />}
      <span className={styles.time} title={description}>
        {formatPlaybackTime(timeline.position)}
        <span> /{total}</span>
      </span>
    </div>
  );
}

/**
 * The held sound's name, or why the sound didn't play. A missing file shows
 * its path and a Locate button.
 */
function PlayerTitle({ player, state, reveal }: PlayerTitleProps) {
  const missing = state.missingFile ? missingFileText(state.missingFile) : null;
  const tooltip = missing ? missingTitle(missing.text) : state.error || state.sound?.name;

  return (
    <span className={styles.heading}>
      <ScrollingTitle
        text={titleText(state, missing)}
        path={missing?.path}
        title={tooltip}
        alert={Boolean(state.error) && !state.unsupported}
        onActivate={reveal}
        hint="Show in list"
      />
      <TrackCount row={state.error ? null : state.sound} className={styles.tracks} />
      {missing && (
        <button
          type="button"
          className={styles.find}
          disabled={state.locatingFile}
          data-no-drag=""
          aria-label={findLabel(missing.path)}
          onClick={() => {
            void player.locateFile();
          }}
        >
          {state.locatingFile ? "Locating…" : "Locate…"}
        </button>
      )}
    </span>
  );
}

/** Loop, Play on select, Autoplay and the track and variation choices. */
function PlayerModes({ player, state }: PlayerPartProps) {
  return (
    <div className={styles.modes}>
      <button
        type="button"
        className={styles.loop}
        aria-label="Loop sound"
        aria-pressed={state.looping}
        disabled={Boolean(state.selection.eventLive)}
        title={state.looping ? "Disable looping" : "Enable looping"}
        onClick={() => player.setLoop(!state.looping)}
      >
        <RepeatIcon />
      </button>
      <button
        type="button"
        className={styles.loop}
        aria-label="Play sounds when selected"
        aria-pressed={state.playOnSelect}
        title={PLAY_ON_SELECT_TITLE}
        onClick={() => player.setPlayOnSelect(!state.playOnSelect)}
      >
        <HeadphonesIcon />
      </button>
      <label className={styles.autoplay} title={AUTOPLAY_TITLE}>
        <input type="checkbox" checked={state.autoplay} onChange={event => player.setAutoplay(event.target.checked)} />
        <SmallCheckIcon />
        <span>Autoplay</span>
      </label>
      <PlaybackChoices player={player} state={state} />
    </div>
  );
}

/** Return why the held sound has nothing to play, or null. */
function emptyReason(state: PlayerState): string | null {
  if (state.error || !state.sound?.empty) {
    return null;
  }

  return state.sound.empty;
}

/** Return the title's text: the held sound's name, or why it didn't play. */
function titleText(state: PlayerState, missing: MissingFileText | null): string {
  if (missing) {
    return missing.lead;
  }

  if (!state.error) {
    return state.sound?.name ?? "Nothing playing";
  }

  return state.unsupported ? state.error : couldntPlay(state.error);
}

/** Return the total that the time shows while the sound's length is unknown. */
function unknownTotal(state: PlayerState, preparing: boolean, empty: string | null): string {
  if (state.selection.eventLive) {
    return "Live";
  }

  if (preparing) {
    return "…";
  }

  if (state.sound && state.status !== "error" && !empty) {
    return "Unknown";
  }

  return "–:––";
}

/**
 * Return the list's state icons for the held sound, updated with what
 * playback found out: why the sound is empty and whether it holds its last
 * notes.
 */
function shownStates(state: PlayerState, timeline: PlaybackTimeline, empty: string | null): SoundStates {
  const states: SoundStates = state.error || !state.sound ? {} : { ...state.sound.states };
  if (empty) {
    states.empty = empty;
  } else {
    delete states.empty;
  }

  // The sound holds its last notes until the game stops it. Its length is one
  // pass through that loop. Loop off plays one pass and Loop on keeps holding.
  const holds = Boolean(state.loop?.holds) && timeline.duration !== null && !state.error;
  if (holds) {
    states.holds = HOLDS_LENGTH;
    delete states.loops;
  }

  return states;
}
