// MIDI device names are requested only while a keyboard is active.
// Listing devices can open them, so the status bar must not poll while idle.

import { useEffect, useState } from "react";
import type { MidiInputs } from "../../../shared/playing";
import { getMidiInputs, onMidiInputsChange } from "../../features/keyboard/keyboardHost";

/**
 * Follow the available MIDI inputs while active. Return null while inactive.
 *
 * Listing inputs opens the devices. Pass true only while the keyboard is open
 * and MIDI input is enabled.
 */
export function useMidiInputs(active: boolean): MidiInputs | null {
  const [inputs, setInputs] = useState<MidiInputs | null>(null);

  useEffect(() => {
    if (!active) {
      return;
    }

    let live = true;
    const off = onMidiInputsChange(found => {
      if (live) {
        setInputs(found);
      }
    });

    getMidiInputs().then(
      found => {
        if (live) {
          setInputs(found);
        }
      },
      () => {},
    );

    return () => {
      live = false;
      off();
    };
  }, [active]);

  return active ? inputs : null;
}
