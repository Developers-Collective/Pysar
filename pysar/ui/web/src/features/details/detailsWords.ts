// Wording for sound and archive facts in Details. This includes playback,
// missing files and discarding edits. Settings field wording is in fieldWords.

import { andList, count, noun, plural } from "../../core/wording/words";
import { PAN_HINT } from "./fieldWords";

export const ADD_TITLE = "Add it to an open archive as a new sound";
export const actionsLabel = (name: string): string => `Actions for ${name}`;
export const playLabel = (name: string, playing: boolean): string => `${playing ? "Pause" : "Play"} ${name}`;

export const EMBEDDED_HINT = "The files the archive holds inside it";

/** Label files read from the archive's folder, such as stream files. */
export const BESIDE_LABEL = "Files beside it";
export const BESIDE_HINT = "Stream files, wave archives and other files the archive reads from its folder";
export const missingCount = (missing: number): string => `${count(missing)} missing`;
export const foundOthers = (matched: number, total: number): string =>
  `Found ${count(matched)} of ${plural(total, "missing file")}. This one is still missing.`;
export const LOCATE_NOTE = "Find the file or a folder to search. The archive keeps the path it stores.";
export const COLLECTION_READ_ONLY = "Pysar opens this collection read-only.";
export const ARCHIVE_READ_ONLY = "Pysar opens this archive read-only.";
export const loopTitle = (start: number, end: number): string => `Loops from sample ${count(start)} to ${count(end)}`;

/** Format "211,050 samples at 32,000 Hz" with nonbreaking unit spaces. */
export const samplesAt = (samples: number, rate: number): string =>
  `${count(samples)} ${noun(samples, "sample")} at ${count(rate)} Hz`;
export const VOLUME_SHORT = "Vol.";
export const REPLACED_NOTE = "Saving the archive writes the new audio there.";
export const ENTER_PATH = "Enter a file path.";
export const PATH_FIELD_TITLE = "Relative to the archive with forward slashes. Enter applies and Esc puts it back.";

/**
 * The tooltip of the pencil next to the stored path. Pass others when other
 * sounds play the same file. The tooltip then says their path changes too.
 */
export function pathHint(others: number): string {
  return [
    "Change the path the archive stores. The file doesn't move: the sound plays what's at the new path.",
    ...(others > 0 ? [`It's also the file of ${plural(others, "other sound")}. Their path changes with it.`] : []),
  ].join("\n");
}

/**
 * The tooltip of a stream's Tracks heading. Pass several when the stream has
 * more than one track. Pass archive when the archive stores the track mix
 * instead of the stream file.
 */
export function tracksTitle(several: boolean, archive: boolean): string {
  return [
    ...(several ? ["Layers the game can mix on their own, like drums that join in later."] : []),
    archive
      ? "The archive stores this mix for the sound. Change it in the track mix under Settings."
      : "This mix comes with the stream file.",
  ].join("\n");
}

/** Format zero-based channels as a layout, like "Stereo (channels 3 and 4)". */
export function channelLayout(channels: readonly number[]): string {
  const numbers = channels.map(channel => channel + 1);
  if (numbers.length === 1) {
    return `Mono (channel ${numbers[0]})`;
  }

  const list = `${numbers.slice(0, -1).join(" ")} and ${numbers[numbers.length - 1]}`;
  return `${numbers.length === 2 ? "Stereo" : `${numbers.length} channels`} (channels ${list})`;
}

/** Describe a track's channels and mix in words and as stored values. */
export function trackHint(
  track: {
    channels: readonly number[];
    volume: number;
    pan: number;
  },
  index: number | null,
  heard: { volume: string; pan: string },
  off: boolean,
): string {
  const layout = channelLayout(track.channels);
  return [
    index === null ? layout : `Track ${index + 1}: ${layout}`,
    `Volume ${heard.volume}. Stored as ${track.volume}: 127 is full volume and up to 255 amplifies.`,
    `Pan ${heard.pan}. Stored as ${track.pan}. ${PAN_HINT}`,
    ...(off ? ["The sound's settings leave this track out."] : []),
  ].join("\n");
}

export const ENTRY_HINT = "The entry of the wave sound data that the sound plays";

/** Format a wave's displayed index and archive total, like "2 of 5". */
export const waveOf = (index: number, total: number): string => `${index} of ${count(total)}`;

/**
 * Where a note's wave comes from: the wave archive's name, or "wave archive
 * 3" for one without a name. On the Wii a wave without a wave archive is one
 * of the wave sound data's own waves.
 */
export const waveSource = (archive: string | null, wii: boolean, archiveId: number | null): string =>
  archive ??
  (wii ? "the wave sound data's own waves" : archiveId === null ? "a wave archive" : `wave archive ${archiveId}`);
export const waveHint = (source: string): string => `The wave the note plays, from ${source}`;
export const WAVE_ARCHIVE_HINT = "The wave archive that holds the wave";
export const waveformLabel = (from: string | null, to: string | null): string =>
  from !== null && to !== null ? `Waveform looping from ${from} to ${to}` : "Waveform";

export const savedFile = (name: string): string => `Saved ${name}.`;
export const NO_REGION_EXPORT = "This version of Pysar can't export regions.";
export const edgeName = (index: number, edge: "start" | "end"): string =>
  `${edge === "start" ? "Start" : "End"} of region ${index}`;
export const edgeTitle = (name: string, at: string, movable: boolean): string =>
  movable ? `${name} at ${at}. Drag it or use the arrow keys. Enter applies.` : `${name} at ${at}`;
export const playRegionLabel = (index: number, pausing: boolean): string =>
  `${pausing ? "Pause" : "Play"} region ${index}`;
export const loopRegionLabel = (index: number): string => `Loop region ${index}`;
export const mergeRegionsLabel = (index: number): string => `Merge regions ${index} and ${index + 1}`;
export const mergeTitle = (index: number): string => `Merge with region ${index + 1}`;
export const deleteRegionLabel = (index: number): string => `Delete region ${index}`;
export const regionLimit = (limit: number): string => `A stream holds at most ${count(limit)} regions.`;
export const SPLIT_TITLE = "Split the region at the playhead";
export const SPLIT_NEEDS_PLAYHEAD = "Play the stream to place the playhead in a region.";
export const FROM_FILE_TITLE = "Read regions from WAV markers or an Audacity label file";
export const NO_REGIONS = "This stream's version has no regions.";
export const EXPORT_REGIONS_TITLE = "Save the regions as an Audacity label file";
export const regionNameLabel = (index: number): string => `Name of region ${index}`;
export const REGION_NAME_TITLE = "The name the game finds the region by. Enter renames it.";

export const voiceTableNote = (table: string): string =>
  "The game reads this voice line's length and encoding from " +
  table +
  ". Saving updates it. The line stays DSP-ADPCM.";
export const NO_EVENT = "No event plays this recording.";
export const andMoreLower = (more: number): string => `and ${count(more)} more`;

/**
 * What follows the sound's label in the missing-file notice: "#117 SE_JUMP
 * needs it."
 */
export const NEEDS_IT = "needs it.";
export const FOUND_FILES_NOTE = "Found files play until this tab closes. The archive keeps its paths.";
export const SEARCH_FOLDER_TITLE = "Look for every missing file of the archive in a folder and its subfolders";

export const discardLabel = (name: string): string => `Discard changes to ${name}`;

/**
 * The tooltip of a sound's Discard button. Pass others when other sounds
 * share what this sound plays. The tooltip then says their changes go too.
 */
export function discardHint(name: string, others: number): string {
  return [
    `Discard all changes to ${name} since the archive was last saved…`,
    ...(others > 0
      ? [`Also for ${plural(others, "other sound")} that ${others === 1 ? "shares" : "share"} what it plays`]
      : []),
  ].join("\n");
}
export const discardQuestion = (name: string): string => `Discard every change to ${name} since the last save?`;

/**
 * The sentence about other sounds whose changes go back too, like "SE_A and 2
 * other sounds play the same file. It goes back for them too."
 *
 * names holds the first few of those sounds and others counts all of them.
 * what says what they share with the sound: "entry", "settings" or null for
 * the file.
 */
export function sharedChanges(names: readonly string[], others: number, what: string | null): string {
  const rest = others - names.length;
  const listed = rest > 0 ? [...names, plural(rest, names.length ? "other sound" : "sound")] : names;
  const subject = listed.length ? andList(listed) : plural(others, "other sound");
  const them = others === 1 ? "it" : "them";
  const verb = (one: string, many: string) => (others === 1 ? one : many);
  if (what === "entry") {
    return `${subject} ${verb("plays", "play")} the same note. It goes back for ${them} too.`;
  }

  if (what === "settings") {
    return `${subject} ${verb("changes", "change")} back with it.`;
  }

  return `${subject} ${verb("plays", "play")} the same file. It goes back for ${them} too.`;
}

/** List dependent edits that will also be reverted, each in quotes. */
export const alsoReverts = (descriptions: readonly string[]): string =>
  `Also reverts dependent edits: ${andList(descriptions.map(each => `“${each}”`))}.`;
export const discardedNote = (keys: string): string => `Discarded the changes. Undo with ${keys}.`;

/**
 * What a stream's regions are. Pass named when the game finds the regions by
 * name as well as by number.
 */
export const regionsIntro = (named: boolean): string =>
  "Parts of the stream the game plays on their own and " +
  (named ? "finds by number or name" : "picks by number") +
  "." +
  " Like the sections of a level's music.";

export const sequenceReplacementTitle = (rEPLACE_SUB: string): string =>
  `From a MIDI, MML or sequence file. ${rEPLACE_SUB}.`;

export const REPLACE_WAVES_HINT = "Replace the waves its notes play with audio files";

export const ARCHIVE_UNAVAILABLE = "This archive is no longer available.";

export const STREAM_FILE_STATUS = {
  stored: "In the archive",
  found: "Found",
  missing: "Missing",
  replaced: "New audio",
  none: "No file",
} as const;
