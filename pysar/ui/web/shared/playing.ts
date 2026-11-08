// Playing the keyboards from MIDI input devices (pysar/ui/playback/midi_input.py)

/** The program MIDI notes play: one of the archive's banks, or a bank of a sequence sound
    by its index in the sound's banks */
export type PlayingTargetRequest =
  | { archiveId: string; bankIndex: number; program: number }
  | { archiveId: string; soundId: number; bank: number; program: number };

export interface MidiInputs {
  /** false where the system has no MIDI support Pysar can use */
  available: boolean;
  /** Device names, numbered when the same one is connected twice */
  devices: string[];
}

/** The midiInput setting: every device, one by name, or none */
export type MidiInputChoice = "all" | "off" | { device: string };
