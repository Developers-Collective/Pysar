import type { CSSProperties, ReactElement } from "react";
import type { BankProgram, BankWave } from "../../../shared/banks";
import { HeadphonesIcon, PlaybackIcon, RepeatIcon, SkipIcon } from "../../ui/icons";
import { ToolbarTakeover } from "../../ui/toolbar/ToolbarPlace";
import bar from "../player/PlayerBar.module.css";
import { formatPlaybackTime as time } from "../player/playerTime";
import { waveLabel } from "./bankRegionWords";
import { keySpan, noteName } from "./banksModel";
import {
  LOOP_REGION_TITLE,
  PLAY_REGION_TITLE,
  playNearRootTitle,
  REGION_AUTOPLAY_TITLE,
  regionPlayerTitle,
} from "./banksWords";
import type { BankPicks } from "./useBankWorkspace";

/**
 * The Banks view's player, in the toolbar where the sound player is
 * otherwise. It looks like the sound player and plays the first picked
 * region at its root key. Previous and next pick the program's neighbouring
 * region. The headphones button turns Autoplay on and off. Autoplay plays
 * each program and region as the user picks it.
 *
 * Pass program as null while the bank loads or can't be read. The player
 * then has nothing to play.
 */
export function RegionPlayer({
  program,
  picked,
  waves,
  picks,
}: {
  program: BankProgram | null;
  picked: readonly number[];
  waves: ReadonlyMap<number, BankWave>;
  picks: BankPicks;
}): ReactElement {
  const { note, playback } = picks;
  const region = program?.regions[picked[0] ?? 0];
  const wave = region ? waves.get(region.wave) : undefined;
  const playable = Boolean(program && region && note);
  const title =
    program && region
      ? regionPlayerTitle(program.number, keySpan(region.keys), waveLabel(wave, region.wave))
      : "Nothing to play";
  const progress = note && playable && playback.playing ? (playback.elapsed / note.held) * 100 : 0;
  const playTitle =
    note && region && note.key !== region.rootKey && program?.stores?.rootKey !== false
      ? playNearRootTitle(noteName(note.key), noteName(region.rootKey))
      : PLAY_REGION_TITLE;

  return (
    <ToolbarTakeover at="player">
      <div className={bar.player} role="group" aria-label="Region player" data-active={playable}>
        <div className={bar.transport}>
          <button
            className={bar.skip}
            type="button"
            aria-label="Previous region"
            title="Previous region"
            disabled={!program || !picks.canStep(-1)}
            onClick={() => picks.step(-1)}
          >
            <SkipIcon previous />
          </button>
          <button
            className={bar.play}
            type="button"
            aria-label={playback.playing ? "Stop the region" : "Play the region"}
            title={playback.playing ? "Stop" : playTitle}
            disabled={!playable && !playback.playing}
            onClick={playback.toggle}
          >
            <PlaybackIcon pause={playback.playing} />
          </button>
          <button
            className={bar.skip}
            type="button"
            aria-label="Next region"
            title="Next region"
            disabled={!program || !picks.canStep(1)}
            onClick={() => picks.step(1)}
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
              {time(playback.elapsed)}
              <span> / {time(note?.held ?? 0)}</span>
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
                aria-label="Loop region"
                aria-pressed={playback.loop}
                title={LOOP_REGION_TITLE}
                onClick={() => playback.setLoop(!playback.loop)}
              >
                <RepeatIcon />
              </button>
              <button
                type="button"
                className={bar.loop}
                aria-label="Play regions when selected"
                aria-pressed={playback.autoplay}
                title={REGION_AUTOPLAY_TITLE}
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
