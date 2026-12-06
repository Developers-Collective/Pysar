// Replace waves: the waves that a sequence sound plays, one row each. A row
// plays its wave and replaces it with a file. Each replace is one edit of
// its own, and the sheet stays open for the next wave. Done closes it.

import { type ReactElement, useContext, useId, useLayoutEffect, useRef } from "react";
import type { SequenceWave } from "../../../shared/sequenceWaves";
import { closePageMenus } from "../../core/menuState";
import { soundLabel } from "../../core/wording/words";
import buttons from "../../ui/Button.module.css";
import { LoopIcon, SmallCheckIcon, SmallPlayIcon, StopIcon } from "../../ui/icons";
import { errorToast, showToast } from "../../ui/notify/Toasts";
import kit from "../../ui/sheet/Sheet.module.css";
import { formatSeconds, waveDetail, waveLabel } from "../banks/bankRegionWords";
import { SoundPlayerContext } from "../player/playerContext";
import { undoReplace } from "./replaceHost";
import styles from "./SequenceWavesSheet.module.css";
import { replaceProblem, storedWave, waveKey, waveSeconds } from "./sequenceWavesModel";
import {
  FINDING_WAVES,
  MAY_PLAY_MORE,
  NO_WAVES,
  PLAY_WAVE,
  playedFrom,
  REPLACE_WAVE_HINT,
  SHARED,
  SHARED_NOTE,
  STOP_WAVE,
  sharedTitle,
  wavesReplaced,
  wavesTitle,
} from "./sequenceWavesWords";
import { type SequenceWavesState, useSequenceWaves, useWaveAudition, type WaveAudition } from "./useSequenceWaves";

const SMALL = `${buttons.button} ${buttons.sm}`;

/** The archive and the sequence sound whose waves the sheet lists. */
export interface WavesRequest {
  sessionId: string;
  soundId: number;
  name: string;
}

/**
 * The Replace waves sheet of one sequence sound.
 *
 * Closing it after a replace shows a toast that counts the replaced waves.
 * The toast offers Undo after a single replace. Several replaces are undone
 * one by one from the Edit menu.
 */
export function SequenceWavesSheet({ request, onClose }: { request: WavesRequest; onClose(): void }): ReactElement {
  const { sessionId, soundId, name } = request;
  const player = useContext(SoundPlayerContext);
  const waves = useSequenceWaves(sessionId, soundId);
  const audition = useWaveAudition(sessionId);
  const layer = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const label = soundLabel(soundId, name);
  const { listed, problem } = waves;

  // The modal traps focus and returns it to the invoking control on close.
  useLayoutEffect(() => {
    closePageMenus();
    const dialog = layer.current;
    const previous = document.activeElement;
    dialog?.showModal();

    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  }, []);

  function close(): void {
    audition.stop();
    onClose();
    const [edit] = waves.edits;
    if (edit === undefined) {
      return;
    }

    // What the player kept of the sound is the old audio.
    player?.invalidateSound(sessionId, soundId);
    const undo = (): void => {
      void undoReplace(sessionId, edit).then(
        answer => {
          if (answer.error !== undefined) {
            showToast(errorToast(answer));
          } else {
            player?.invalidateSound(sessionId, soundId);
          }
        },
        (reason: unknown) => showToast(errorToast(reason)),
      );
    };

    showToast({
      text: wavesReplaced(waves.edits.length, label),
      ...(waves.edits.length === 1 ? { undo } : {}),
    });
  }

  return (
    <dialog
      ref={layer}
      className={kit.layer}
      aria-labelledby={heading}
      onCancel={event => {
        event.preventDefault();
        if (waves.busy === null) {
          close();
        }
      }}
    >
      <div className={kit.scrim} aria-hidden="true" />
      <div className={kit.sheet} data-size="lg" data-scroll="" aria-busy={waves.busy !== null || undefined}>
        <header className={kit.header}>
          <h2 id={heading} className={kit.title}>
            {wavesTitle(label)}
          </h2>
        </header>
        <div className={kit.body}>
          {!listed && !problem && <p className={styles.quiet}>{FINDING_WAVES}</p>}
          {listed && listed.waves.length === 0 && <p className={styles.quiet}>{NO_WAVES}</p>}
          {listed && listed.waves.length > 0 && (
            <ul className={styles.waves}>
              {listed.waves.map(wave => (
                <WaveRow key={waveKey(wave)} wave={wave} waves={waves} audition={audition} />
              ))}
            </ul>
          )}
          {listed && !listed.complete && <p className={styles.quiet}>{MAY_PLAY_MORE}</p>}
          {problem && <p role="alert">{problem}</p>}
          {listed && listed.waves.length > 0 && <p className={styles.quiet}>{SHARED_NOTE}</p>}
        </div>
        <footer className={kit.footer}>
          <div className={kit.actions}>
            <button
              type="button"
              className={`${buttons.button} ${buttons.primary}`}
              disabled={waves.busy !== null}
              onClick={close}
            >
              Done
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}

// One wave: its play button, its name and length, where it's played from and
// its Replace button. A wave that no file can replace says why.
function WaveRow({
  wave,
  waves,
  audition,
}: {
  wave: SequenceWave;
  waves: SequenceWavesState;
  audition: WaveAudition;
}): ReactElement {
  const key = waveKey(wave);
  const playing = audition.playing === key;
  const seconds = waveSeconds(wave);
  const problem = replaceProblem(wave);

  return (
    <li className={styles.wave} data-busy={waves.busy === key || undefined}>
      <button
        type="button"
        className={styles.play}
        aria-label={playing ? STOP_WAVE : PLAY_WAVE}
        title={playing ? STOP_WAVE : PLAY_WAVE}
        disabled={!storedWave(wave)}
        onClick={() => audition.toggle(wave)}
      >
        {playing ? <StopIcon /> : <SmallPlayIcon />}
      </button>
      <span className={styles.name} title={waveDetail(wave)}>
        <span>{waveLabel(wave)}</span>
        {wave.loops === true && <LoopIcon />}
      </span>
      <span className={styles.from} title={playedFrom(wave.program, wave.bank)}>
        {playedFrom(wave.program, wave.bank)}
      </span>
      <span className={styles.length}>{seconds === null ? "–" : formatSeconds(seconds)}</span>
      <span className={styles.mark}>
        {waves.replaced.has(key) ? (
          <SmallCheckIcon aria-label="Replaced" />
        ) : (
          wave.others > 0 && <span title={sharedTitle(wave.others)}>{SHARED}</span>
        )}
      </span>
      <button
        type="button"
        className={SMALL}
        disabled={problem !== null || waves.busy !== null}
        title={problem ?? REPLACE_WAVE_HINT}
        onClick={() => void waves.replace(wave)}
      >
        Replace…
      </button>
    </li>
  );
}
