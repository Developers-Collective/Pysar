// Wording shared by the New sound sheet and its batch form. Describes file
// choices, name conflicts and the position of added sounds in the archive.

import { plural, soundLabel } from "../../core/wording/words";

export const START_FAILED = "Couldn't start a new sound";

/** Name a file that the host could not read for the batch form. */
export const unreadable = (fileName: string): string => `${fileName} can't be read. Leave it out or pick another file.`;
export const addInstead = (kindTitle: string): string => `Add as a ${kindTitle.toLowerCase()} instead`;
export const nameFor = (fileName: string): string => `Name for ${fileName}`;
export const leaveOut = (fileName: string): string => `Leave out ${fileName}`;

/**
 * The tooltip of Set up like: what the new sound copies from the chosen sound.
 * When Pysar chose that sound itself, the tooltip adds why.
 */
export const likeHint = (copies: string, why: string | null | undefined, picked: boolean): string =>
  why && picked ? `${copies.replace(/\.$/, "")}. ${why}` : copies;

/**
 * The error when Show looks for an added sound that was deleted since, like
 * "#6781 STRM_MY_SONG isn't in the archive anymore."
 */
export const goneText = (soundId: number, name: string): string =>
  `${soundLabel(soundId, name)} isn't in the archive anymore.`;

export const DROP_ADD_OR_OPEN = "Drop to add or open";

export const dropAddTitle = (value: string, title: string): string => `Drop to add ${value} to ${title}`;

export const duplicateSound = (name: string): string => `${name} is in the list more than once.`;

export const addedAfter = (ids: string, after: string): string => `${ids}, after ${after}.`;

export const addedSounds = (length: number, value: number, value2: number): string =>
  `Added ${length} sounds as #${value}–#${value2}.`;

export const newSoundPosition = (nextId: number, after: string): string => `Becomes #${nextId}, after ${after}.`;

/** The Set up like choice that copies no sound. Its fields show below it. */
export const LIKE_NO_SOUND = "No other sound";
export const LIKE_NO_SOUND_HINT = "Choose what it needs below. Everything else starts at its default.";

/**
 * A stream's channels with the tracks they make, like "4 channels in 2
 * tracks". A track holds two channels, and the last one of an odd count
 * holds one.
 */
export const channelsInTracks = (channels: number): string =>
  `${channels} channels in ${plural(Math.ceil(channels / 2), "track")}`;

export const LOOP_POINTS_FOUND = "Loop points found in the file";

export const NO_LOOP_POINTS = "No loop points in the file";
