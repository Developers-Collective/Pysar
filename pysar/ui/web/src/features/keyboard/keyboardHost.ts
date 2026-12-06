// Host calls and events for listing MIDI devices and for the program that
// MIDI input plays.

import type { MidiInputs, PlayingTargetRequest } from "../../../shared/playing";
import { hostOr, on } from "../../core/hostBridge";

/**
 * Make MIDI input play target, or nothing for null. Calls can arrive out of
 * order, so the host ignores a call whose serial isn't above the window's
 * last one.
 */
export const setPlayingTarget = (target: PlayingTargetRequest | null, serial: number): Promise<void> =>
  hostOr("setPlayingTarget", undefined, target, serial);

export const getMidiInputs = (): Promise<MidiInputs> =>
  hostOr<MidiInputs>("getMidiInputs", { available: false, devices: [] });

export const onMidiInputsChange = (listener: (inputs: MidiInputs) => void): (() => void) =>
  on<MidiInputs>("desktop.midiInputs", listener);

/** Listen for the keys that MIDI input holds, as MIDI key numbers. */
export const onMidiKeys = (listener: (keys: number[]) => void): (() => void) =>
  on<{ keys: number[] }>("desktop.midiKeys", ({ keys }) => listener(keys));
