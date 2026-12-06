/**
 * The bank and program that incoming MIDI notes play. Select an archive bank by
 * bankIndex or a sequence sound's bank by its slot index.
 */
export type PlayingTargetRequest =
  | {
      archiveId: string;
      bankIndex: number;
      program: number;
    }
  | {
      archiveId: string;
      soundId: number;
      bank: number;
      program: number;
    };

/** Connected MIDI device names and whether the host supports MIDI input. */
export interface MidiInputs {
  /** False where the system has no MIDI support Pysar can use. */
  available: boolean;

  /** Device names, numbered when the same one is connected twice. */
  devices: string[];
}

/** The midiInput setting: every device, one by name, or none. */
export type MidiInputChoice = "all" | "off" | { device: string };
