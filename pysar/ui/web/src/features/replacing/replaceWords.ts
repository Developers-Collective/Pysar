// Explanations for replacement audio choices, including loops and stream
// regions. The replacement model supplies comparisons and available choices.

import { plural } from "../../core/wording/words";

export const SHARED_HEADING = "This stream file is shared";
export const NO_OWN_FILE = "This game finds its streams by a list of its own. It can't take a new file.";
export const REGIONS_TITLE = "Parts of the stream the game plays on their own and picks by number";
export const ENCODING_PICKED = "Picked from the audio it replaces";

/** Format the regions heading as "Its region" or "Its 4 regions". */
export const regionsHeading = (regions: number): string =>
  `Its ${regions === 1 ? "region" : plural(regions, "region")}`;

export const SEQUENCE_FILE_TYPES = "MIDI, MML or sequence files";

/** The check line of a set loop, like "Loops from 0:03.23 to 2:24.40." */
export const loopsBetween = (start: string, end: string): string => `Loops from ${start} to ${end}.`;

/** What the check line adds when the loop ends before the audio does. */
export const cutAfterLoop = (cut: string): string => `The ${cut} after it aren't stored.`;
export const PLAYS_ONCE = "Plays once without a loop.";

/** Why the loop's numbers don't work, like for a start past the end. */
export const loopRangeError = (samples: string): string =>
  `The loop needs a start before its end, both within the audio's ${samples} samples.`;
export const LOOP_AUDIO = "Loop the audio";
export const LOOP_CUT_HINT =
  "The game plays to the loop end and starts over at the loop start. Audio after the end isn't stored.";
export const PREVIEW_HINT = "Play the audio with this loop";
export const SET_START_HINT = "Set the loop start to where the new audio plays now";
export const SET_END_HINT = "Set the loop end to where the new audio plays now";

export const replacementDoesNotLoop = (fileName: string): string => `${fileName} plays once. The original loops.`;

export const ownReplacementFile = (ownPath: string): string => `Gives it its own file, ${ownPath}.`;

export const OWN_STREAM = "Gives it its own stream in the archive.";

export const overwriteTrack = (file: string, value: string): string =>
  `Overwrites ${file}. ${value} play the new audio.`;

export const NOW_OWN_FILE = (done: string): string => `${done} It now has its own file.`;

/**
 * The drop label over a sound that can't take the dragged file, like "#117
 * SE_JUMP takes WAV files."
 */
export const takesOnly = (sound: string, files: string): string => `${sound} takes ${files}.`;
