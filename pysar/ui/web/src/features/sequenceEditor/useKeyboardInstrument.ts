import { useEffect, useRef, useState } from "react";
import type { KeyboardBank } from "../../../shared/sequences";
import { errorMessage } from "../../core/common";
import { BANK_UNAVAILABLE } from "./editorWords";
import { preparePlayback, sequenceKeyboard } from "./sequenceHost";

/** The bank and the program that the sequence keyboard plays notes with. */
export interface KeyboardInstrument {
  /** The sound's banks. Null while they load and when they can't be loaded. */
  bank: KeyboardBank | null;

  /** Which of the sound's banks the keyboard plays. */
  bankIndex: number;
  program: number;

  /** The programs of the picked bank. Empty until the banks load. */
  programs: readonly number[];

  /** The picked bank's name. Undefined until the banks load. */
  bankName: string | undefined;

  /** Why the banks couldn't be loaded, or "". */
  error: string;

  /** Play another bank of the sound, starting with its first program. */
  pickBank(index: number): void;
  pickProgram(program: number): void;

  /** The sequence's tracks that start with the program. */
  tracksOf(program: number): number[];
}

/**
 * Load the banks of the sound that plays focusLabel and keep the pick.
 *
 * The host looks up the banks for focusLabel, the label that the editor plays
 * from. A new revision loads them again. The picked bank and program stay if
 * the new banks still have them.
 */
export function useKeyboardInstrument({
  documentId,
  soundId,
  focusLabel,
  revision,
}: {
  documentId: string;
  soundId: number;
  focusLabel: string;
  revision: number;
}): KeyboardInstrument {
  const [bank, setBank] = useState<KeyboardBank | null>(null);
  const [bankIndex, setBankIndex] = useState(0);
  const [program, setProgram] = useState(0);
  const [error, setError] = useState("");

  // The archive, sound and label that the loaded bank is for. An edit of the
  // archive loads the bank again for the same label. The old bank stays while
  // the new one loads. The picked bank and program stay afterwards if the new
  // bank still has them. Held keys and MIDI notes play on.
  const shownFor = useRef<string | null>(null);
  const picked = useRef({ bankIndex, program });
  picked.current = { bankIndex, program };

  useEffect(() => {
    const showing = JSON.stringify([documentId, soundId, focusLabel]);
    const again = shownFor.current === showing;
    shownFor.current = showing;
    let active = true;
    if (!again) {
      setBank(null);
    }
    setError("");

    const timer = setTimeout(() => {
      void sequenceKeyboard(documentId, soundId, { focusLabel })
        .then(result => {
          if (!active) {
            return;
          }

          if (result && "banks" in result) {
            const kept = again ? result.banks.find(item => item.index === picked.current.bankIndex) : undefined;
            setBank(result);
            if (kept) {
              setProgram(
                kept.programs.includes(picked.current.program) ? picked.current.program : (kept.programs[0] ?? 0),
              );
            } else {
              setBankIndex(result.bank);
              setProgram(result.defaultProgram);
            }

            // Open the audio output now so the first key sounds without delay.
            void preparePlayback(documentId).catch(() => {});
          } else {
            setError(result && "error" in result ? result.error : BANK_UNAVAILABLE);
          }
        })
        .catch(reason => {
          if (active) {
            setError(errorMessage(reason));
          }
        });
    }, 80);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [documentId, soundId, focusLabel, revision]);

  const own = bank?.banks.find(item => item.index === bankIndex);

  function pickBank(index: number) {
    setBankIndex(index);
    setProgram(bank?.banks.find(item => item.index === index)?.programs[0] ?? 0);
  }

  function tracksOf(id: number): number[] {
    const starting = bank?.tracks.filter(track => track.bank === bankIndex && track.program === id) ?? [];

    return starting.map(track => track.track);
  }

  return {
    bank,
    bankIndex,
    program,
    programs: own?.programs ?? [],
    bankName: own?.name,
    error,
    pickBank,
    pickProgram: setProgram,
    tracksOf,
  };
}
