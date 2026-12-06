import type { CSSProperties, ReactElement } from "react";
import type { WaveRow } from "../../../shared/waves";
import { HeadphonesIcon, PlaybackIcon, RepeatIcon, SkipIcon } from "../../ui/icons";
import { ToolbarTakeover } from "../../ui/toolbar/ToolbarPlace";
import bar from "../player/PlayerBar.module.css";
import { formatPlaybackTime as time } from "../player/playerTime";
import type { WavePlayback } from "./useWavePlayback";
import { useWavePosition } from "./useWavePosition";
import { passSeconds } from "./waveformModel";
import { waveKey } from "./wavesModel";
import { AUTOPLAY_TITLE, nextHint, playerCaption, playHint, previousHint } from "./wavesWords";

/** The selected wave and the ways to move from it, for the toolbar's player. */
export interface WaveToolbarPlayerProps {
  archiveId: string;

  /** The selected wave, or null with none selected. */
  row: WaveRow | null;

  /** The short name of the selected wave's wave archive, like "WA_VO_MARIO". */
  archiveLabel: string;
  playback: WavePlayback;
  canPrevious: boolean;
  canNext: boolean;
  onStep(by: -1 | 1): void;
}

/**
 * The Waves view's player, in the toolbar where the sound player is
 * otherwise. It looks like the sound player and plays the selected wave.
 * Previous and next pick the wave before or after it in the list. Loop lets
 * waves that loop play until stopped, or once when it's off. The headphones
 * button turns Autoplay on and off. Autoplay plays each wave as it's picked.
 */
export function WaveToolbarPlayer(props: WaveToolbarPlayerProps): ReactElement {
  const { archiveId, row, archiveLabel, playback, canPrevious, canNext, onStep } = props;
  const playable = Boolean(row && !row.error);
  const playing = row !== null && playback.playing === waveKey(row);
  const duration = row ? passSeconds(row) : 0;
  const elapsed = useWavePosition(playback.player, archiveId, row, duration) ?? 0;
  const progress = duration > 0 ? (elapsed / duration) * 100 : 0;
  const title = row ? playerCaption(row.name, row.index, archiveLabel) : "Nothing to play";

  return (
    <ToolbarTakeover at="player">
      <div className={bar.player} role="group" aria-label="Wave player" data-active={playable}>
        <div className={bar.transport}>
          <button
            className={bar.skip}
            type="button"
            aria-label="Previous wave"
            title={previousHint()}
            disabled={!canPrevious}
            onClick={() => onStep(-1)}
          >
            <SkipIcon previous />
          </button>
          <button
            className={bar.play}
            type="button"
            aria-label={playing ? "Stop the wave" : "Play the wave"}
            title={playHint(playing)}
            disabled={!playable && !playing}
            onClick={() => row && playback.toggle(row)}
          >
            <PlaybackIcon pause={playing} />
          </button>
          <button
            className={bar.skip}
            type="button"
            aria-label="Next wave"
            title={nextHint()}
            disabled={!canNext}
            onClick={() => onStep(1)}
          >
            <SkipIcon />
          </button>
        </div>
        <div className={bar.track}>
          <div className={bar.caption}>
            <span className={bar.heading}>
              <span className={bar.name} title={title}>
                <span>{title}</span>
              </span>
            </span>
            <span className={bar.time}>
              {time(elapsed)}
              <span> / {time(duration)}</span>
            </span>
          </div>
          <div className={bar.timeline}>
            <div className={bar.seek} style={{ "--played": `${progress}%` } as CSSProperties} data-disabled="">
              <div className={bar.rail} aria-hidden="true">
                <span />
              </div>
            </div>
            <div className={bar.modes}>
              <button
                type="button"
                className={bar.loop}
                aria-label="Loop wave"
                aria-pressed={playback.looping}
                title={playback.looping ? "Disable looping" : "Enable looping"}
                onClick={() => playback.setLoop(!playback.looping)}
              >
                <RepeatIcon />
              </button>
              <button
                type="button"
                className={bar.loop}
                aria-label="Play waves when selected"
                aria-pressed={playback.autoplay}
                title={AUTOPLAY_TITLE}
                onClick={() => playback.setAutoplay(!playback.autoplay)}
              >
                <HeadphonesIcon />
              </button>
            </div>
          </div>
        </div>
      </div>
    </ToolbarTakeover>
  );
}
