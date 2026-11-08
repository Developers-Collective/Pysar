// User settings. The host stores and validates them (pysar/ui/app/settings.py).
import type { MidiInputChoice } from "./playing";

export interface Settings {
  /** One of COLOR_THEMES (src/styles/colorThemes.ts), or "custom" */
  colorTheme: string;
  /** The custom theme's title bar gradient stops as #rrggbb */
  customGradient: [string, string, string];
  /** Content background opacity, 0-100. Below 100 the desktop shows through where the system supports it. */
  contentOpacity: number;
  /** Show the kind of thing being edited in the user's Discord profile (Rich Presence) */
  discordPresence: boolean;
  /** Ask GitHub for newer Pysar releases now and then (pysar/ui/app/updates.py) */
  checkForUpdates: boolean;
  /** Show the sound list's Tracks column */
  tracksColumn: boolean;
  /** The MIDI devices that play the keyboards */
  midiInput: MidiInputChoice;
}

export const DEFAULT_SETTINGS: Settings = {
  colorTheme: "kamek",
  customGradient: ["#3b2c6e", "#2e3170", "#18505e"],
  contentOpacity: 100,
  discordPresence: true,
  checkForUpdates: true,
  tracksColumn: true,
  midiInput: "all",
};
