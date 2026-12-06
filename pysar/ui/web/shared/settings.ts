import type { MidiInputChoice } from "./playing";

/** Light or dark appearance, or whichever the system uses. */
export type ColorModeSetting = "system" | "light" | "dark";

/** Preferences shared between windows and saved by the host. */
export interface Settings {
  /** Light or dark mode. "system" follows the system and its changes. */
  colorMode: ColorModeSetting;

  /** A built-in theme ID or "custom". */
  colorTheme: string;

  /** The custom theme's chrome gradient stops as #rrggbb. */
  customGradient: [string, string, string];

  /**
   * Content background opacity, 0-100. Below 100 the desktop shows through
   * where the system supports it.
   */
  contentOpacity: number;

  /**
   * Show the kind of thing being edited in the user's Discord profile (Rich
   * Presence).
   */
  discordPresence: boolean;

  /** Periodically check GitHub for newer Pysar releases. */
  checkForUpdates: boolean;

  /** Show the sound list's Tracks column. */
  tracksColumn: boolean;

  /** Show the status bar at the bottom of archive windows. */
  statusBar: boolean;

  /** The MIDI devices that play the keyboards. */
  midiInput: MidiInputChoice;
}

// Defaults used before the host loads saved preferences. The gradient
// supplies the initial custom colors until the user chooses their own.
export const DEFAULT_SETTINGS: Settings = {
  colorMode: "system",
  colorTheme: "purple-coin",
  customGradient: ["#3b2c6e", "#2e3170", "#18505e"],
  contentOpacity: 100,
  discordPresence: true,
  checkForUpdates: true,
  tracksColumn: true,
  statusBar: true,
  midiInput: "all",
};
