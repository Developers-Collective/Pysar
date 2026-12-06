// The settings window's notes and messages. Short control labels stay in the
// components that use them.

export const NO_MIDI_DEVICES = "No MIDI devices connected. Connect one to play the keys.";
export const DISCORD_SHARES =
  "Shares app activity and the open resource type with Discord's desktop app while it runs. " +
  "File names and game titles stay private.";
export const UPDATES_CHECK = "Checks GitHub for updates several times a day.";

export const OPACITY_WINDOWS = "Opacity isn't supported on Windows.";
export const OPACITY_COMPOSITOR = "Opacity needs a desktop compositor.";
export const MIDI_NEEDS_ALSA = "MIDI isn't available. Install ALSA (libasound2) and restart Pysar.";
export const MIDI_UNAVAILABLE = "MIDI isn't available on this system.";

/** Label a previously selected MIDI device that is now disconnected. */
export const notConnected = (device: string): string => `${device} (not connected)`;
