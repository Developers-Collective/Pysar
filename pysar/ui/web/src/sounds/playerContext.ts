import { createContext } from "react";
import type { SoundPlayer } from "./SoundPlayer";

/** App's sound player, for playback outside the list and inspectors (like the paste sheet's
    track previews). Going through it keeps the player bar current and one sound playing at a
    time. null in a harness, where nothing plays. */
export const SoundPlayerContext = createContext<SoundPlayer | null>(null);
