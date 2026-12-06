// What the paste sheet's models say. That's the bulk bar's notes, the loop
// texts and the checks of a player's name. Then the retry hints and the
// stream layouts' presets. pasteWords.ts holds what the sheet's components
// say.

export const unchangedSounds = (count: string, what: string, noun: string): string =>
  `${count} of them can't ${what} and ${noun} as before`;

export const PASTE_UNSUPPORTED = (value: string): string => `Can't paste into ${value} archives yet`;

export const sequenceLoopRange = (loopTime: string, loopTime2: string): string =>
  `Loops from ${loopTime} to ${loopTime2}, like the sequence`;

export const SEQUENCE_LOOP_FADE =
  "The sequence's loop. It starts a moment later where the notes from before it have faded,";

export const LOOP_JOINS_QUIETLY = " so it joins without a click.";

export const SOURCE_DOES_NOT_LOOP = "The sequence it was made from doesn't loop";

export const sourceLoopRange = (loopTime: string, loopTime2: string): string =>
  `The sequence loops from ${loopTime} to ${loopTime2}`;

export const BLOCK_ALIGNED_LOOP = "loop aligned to a stream block";

export const BLOCK_ALIGNED_DESCRIPTION = (told: string): string =>
  "" +
  told +
  ". A stream's loop starts where one of its blocks does. It plays a little further " +
  "into the loop first and sounds the same.";

export const dsPlayerConflict = (name: string): string =>
  `On the DS, ${name} can play streams or the other sounds, not both`;

export const fixedStreamLayout = (platform: string, format: string | undefined): string =>
  `${platform} streams are always ${format}`;

export const renderedType = (kindNoun: string): string => `Plays what it renders into, as ${kindNoun}`;

export const PLAYER_NAME_START = "Start the name with a letter or underscore.";

export const PLAYER_NAME_CHARACTERS = "Use letters, digits and underscores.";

export const playerAlreadyExists = (trimmed: string): string =>
  `Player already exists. Select ${trimmed} from the menu.`;

export const PASTE_FAILED = "Couldn't paste the sound. Retry or change options.";

export const retryAsType = (count: string, value: string, value2: string): string =>
  `${count} of them as ${value}, ${value2}`;

export const OTHER_SOUND_UNCHANGED = "the other as it was";

export const OTHER_SOUNDS_UNCHANGED = "the others as they were";

export const RETRY_ON_SHEET = (as: string): string => `${as}. Back on the sheet to go in again.`;

export const RETRY_ONE_DESCRIPTION = "Back on the sheet as it was chosen. Change its type, player and groups there.";

export const RETRY_MANY_DESCRIPTION =
  "Only those that didn't go in, back on the sheet as they were chosen. Change their " +
  "types, players and groups there.";

export const previousAttempt = (kindNoun: string, error: string): string =>
  `Previous attempt as ${kindNoun} failed: ${error}`;

export const TRACKS_TIMED_OUT = "Loading tracks timed out. Retry.";

export const MIXED_TRACK_DESCRIPTION = "Every track mixed into one stereo track, as it's made by default";

export const separateTrackOverflow = (
  room: string,
  value: number,
  length: number,
  value2: number,
  limit: number,
): string =>
  "" +
  room +
  ": the first " +
  value +
  " of its " +
  length +
  " tracks that play notes each on a stream track of its own, the other " +
  value2 +
  " together on stream track " +
  limit;

export const SEPARATE_TRACK_DESCRIPTION = "Each track that plays notes on a stream track of its own";

export const noPlayingTracks = (value: string): string => `${value} of its tracks plays notes`;

export const DRUM_TRACK_DESCRIPTION =
  "The drums on stream track 2 and the rest on 1, for the game to fade in and out by themselves";

export const NO_DRUM_TRACKS = "None of its tracks plays drums";

export const ONLY_DRUM_TRACKS = "All of its tracks that play notes play drums";
