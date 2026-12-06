// Audition individual score notes through the host synth using each track's
// starting bank and program.

import { useCallback, useEffect, useRef } from "react";
import type { KeyboardBank } from "../../../../shared/sequences";
import { KeyboardPlayer } from "../../keyboard/KeyboardPlayer";
import {
  getPlaybackState,
  onPlaybackState,
  pressKeyboardNote,
  releaseKeyboardNote,
  sequenceKeyboard,
  stopKeyboardNote,
} from "../sequenceHost";
import { type AuditionClock, Auditions, type TransportMark, transportMoved } from "./audition";

const clock: AuditionClock = {
  now: () => performance.now(),
  later: (run, milliseconds) => window.setTimeout(run, milliseconds),
  cancel: timer => window.clearTimeout(timer as number),
};

/**
 * Return a callback that auditions one note (track, key, velocity and duration
 * in seconds) once the focused label's bank has loaded.
 */
export function useAudition(
  documentId: string,
  soundId: number,
  focusLabel: string,
  revision: number,
  report: (error: string) => void,
) {
  const bank = useRef<KeyboardBank | null>(null);
  const banked = useRef("");
  const auditions = useRef<Auditions | null>(null);
  const reportRef = useRef(report);
  reportRef.current = report;

  useEffect(() => {
    let active = true;

    // Keep the previous bank across edits on the same label until the updated
    // bank loads, but drop it immediately when switching sounds or labels.
    const shown = `${documentId}\n${soundId}\n${focusLabel}`;
    if (banked.current !== shown) {
      banked.current = shown;
      bank.current = null;
    }

    const timer = window.setTimeout(() => {
      void sequenceKeyboard(documentId, soundId, { focusLabel })
        .then(result => {
          if (!active || !result || "error" in result) {
            return;
          }

          bank.current = result;
        })
        .catch(() => {});
    }, 120);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [documentId, soundId, focusLabel, revision]);

  useEffect(() => {
    const player = new KeyboardPlayer(
      (voice, key, velocity) => {
        const found = bank.current;
        if (!found) {
          return Promise.resolve(null);
        }

        const voiceTrack = Number(voice.split(":")[1]);
        const track = found.tracks.find(each => each.track === voiceTrack);

        return pressKeyboardNote(documentId, found.soundId, {
          voice,
          bank: track?.bank ?? found.bank,
          program: track?.program ?? found.defaultProgram,
          key,
          velocity,
        });
      },
      voice => releaseKeyboardNote(voice),
      error => reportRef.current(error),
      voice => stopKeyboardNote(voice),
    );

    const playing = new Auditions(player, clock);
    auditions.current = playing;

    const stop = (): void => playing.stopAll();
    const down = (event: PointerEvent): void => {
      if (event.button === 0) {
        playing.buttonDown();
      }
    };
    const up = (event: PointerEvent): void => {
      if (!(event.buttons & 1)) {
        playing.buttonUp();
      }
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        playing.stopAll();
      }
    };
    const hidden = (): void => {
      if (document.hidden) {
        playing.stopAll();
      }
    };

    let before: TransportMark | null = null;
    const offTransport = onPlaybackState(state => {
      if (transportMoved(before, state)) {
        playing.stopAll();
      }
      before = { revision: state.revision, status: state.status };
    });

    void getPlaybackState()
      .then(state => {
        if (state && !before) {
          before = { revision: state.revision, status: state.status };
        }
      })
      .catch(() => {});

    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", hidden);

    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", hidden);
      offTransport();

      if (auditions.current === playing) {
        auditions.current = null;
      }
      playing.stopAll();
      player.dispose();
    };
  }, [documentId, soundId, focusLabel]);

  return useCallback((track: number, key: number, velocity: number, seconds: number) => {
    if (bank.current) {
      auditions.current?.play(track, key, velocity, seconds);
    }
  }, []);
}
