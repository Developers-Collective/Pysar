import { createContext } from "react";
import type { SoundPlayer } from "./SoundPlayer";

/**
 * The window's sound player, for playback outside the sound list and
 * Details. Playing through it keeps the player bar current and one sound
 * playing at a time. The value is null in a harness, where nothing plays.
 */
export const SoundPlayerContext = createContext<SoundPlayer | null>(null);
