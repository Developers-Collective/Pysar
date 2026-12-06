// Wording for the Waves view: its wave archives, the wave list, the toolbar's
// wave player and the wave's Details. Describes wave properties and the
// instruments and sounds that use each wave.

import type { ArchiveWave } from "../../../shared/waves";
import { withKeys } from "../../core/commands/commandTable";
import { count, plural } from "../../core/wording/words";

/** A wave's name, or its index when nothing names it, like "Wave 12". */
export const waveTitle = (name: string | null, index: number): string => name ?? `Wave ${index}`;

/**
 * The toolbar player's caption: the wave and its wave archive, like
 * "SE_YAHOO / WA_VO_MARIO" or "Wave 12 / WA_VO_MARIO".
 */
export const playerCaption = (name: string | null, index: number, archive: string): string =>
  `${waveTitle(name, index)} / ${archive}`;

/** The status bar's name for a wave, like "WA_VO_MARIO/12". */
export const wavePlace = (archive: string, index: number): string => `${archive}/${index}`;

/** The play button's tooltip with its shortcut, like "Play (Space)". */
export const playHint = (playing: boolean): string => withKeys(playing ? "Stop" : "Play", "playback.toggle");
export const previousHint = (): string => withKeys("Previous wave", "playback.previous");
export const nextHint = (): string => withKeys("Next wave", "playback.next");
export const AUTOPLAY_TITLE = "Plays each wave as you select it.";

export const EXPORT_WAV = "Export as WAV…";
export const REPLACE_AUDIO = "Replace audio…";
export const SHOW_SOUNDS = "Show sounds";
export const DELETE_WAVE = "Delete";
export const PLAY_FAILED = "Couldn't play the wave";
export const EXPORT_FAILED = "Couldn't export the wave";
export const SHOW_SOUNDS_FAILED = "Couldn't show the sounds";

export const UNUSED_TITLE = "Waves that no instrument or sound plays";

/** The Unreadable scope's tooltip, like "3 waves can't be read". */
export const unreadableTitle = (waves: number): string => `${plural(waves, "wave")} can't be read`;
export const ARCHIVE_UNREADABLE = "Can't be read";

export const COLUMN_HINTS = {
  archive: "The wave archive that holds it: its name, else the bank or wave sounds that play from it",
  index: "Its index in its wave archive, which instruments and wave sounds play it by",
  name: "Named after the first wave sound that plays it",
  size: "As its wave archive stores it",
  used: "How many instruments (programs of banks) and wave sounds play it",
} as const;

/** A looping wave's Length tooltip with its formatted time range. */
export const loopCellTitle = (span: string): string => `Loops ${span}`;

/**
 * The wave sounds that play a wave. The first goes by its name, like
 * "SE_JUMP and 2 more".
 */
export const andMore = (name: string, more: number): string => `${name} and ${count(more)} more`;
export const listFailed = (error: string): string => `Couldn't list the waves. ${error}`;
export const showFailed = (error: string): string => `Couldn't show the wave. ${error}`;

/** Label a wave's play button, like "Play wave 3 of WA_SE". */
export const playWaveLabel = (playing: boolean, index: number, archive: string | undefined): string =>
  `${playing ? "Stop" : "Play"} wave ${index} of ${archive ?? "its wave archive"}`;
export const CANT_REPLACE = "This version of Pysar can't replace waves.";
export const REPLACED = "Replaced the wave's audio.";
export const CANT_DELETE = "This version of Pysar can't delete waves.";

/** The toast after a delete, like "Deleted wave 3 of WA_VO_MARIO.". */
export const waveDeleted = (index: number, archive: string): string => `Deleted wave ${index} of ${archive}.`;

/** The Delete button's tooltip for a wave that can go. */
export const DELETE_TITLE = "Nothing plays it. The waves after it move down by one index. Undo takes it back.";

/** Why Delete is off in a game that finds its waves by ID. */
export const FIXED_WAVES = "The game finds its waves by their IDs.";

// A wave's details

/**
 * The line under a wave's name in Details: the wave's place in its wave
 * archive, then the file format with its version when known. Pass the wave
 * archive's short label as archive.
 *
 * It reads like "WA_VO_MARIO #3 (.bcwav 1.2)", the way the Banks view names
 * a region's wave.
 */
export function waveKicker(wave: ArchiveWave, archive: string): string {
  const place = `${archive} #${wave.row.index}`;

  return wave.version ? `${place} (${wave.extension} ${wave.version})` : place;
}

export const stopLabel = (title: string): string => `Stop ${title}`;
export const playLabel = (title: string): string => `Play ${title}`;
export const hertz = (rate: number): string => `${count(rate)} Hz`;
export const bytes = (value: number): string => plural(value, "byte");

/** The Loop fact's tooltip with its start and end sample numbers. */
export const sampleSpan = (from: number, to: number): string => `Samples ${count(from)}–${count(to)}`;
export const SIZE_HINT = "As its wave archive stores it";
export const NOTHING_PLAYS = "No instrument or sound plays this wave.";
export const READ_ONLY_TITLE = "Pysar opens this archive read-only for now. Its waves can't be changed yet.";

/**
 * The Replace audio tooltip. codec is how the wave is encoded, like "DSP
 * ADPCM".
 */
export const replaceTitle = (codec: string | null): string =>
  `Give it the audio of a file like WAV or FLAC encoded as ${codec || "it was"}. Undo takes it back.`;
export const INSTRUMENTS_HINT = "The programs of banks that play it and the keys they play it on";
export const UNNAMED_BANKS = "Only banks with names can be searched for.";
export const NO_SEQUENCE_SOUND = "No sequence sound plays these banks.";
export const searchTitle = (query: string): string =>
  `Searches the sound list for ${query}: the sequence sounds that play these banks`;
export const showAll = (items: number): string => `Show all ${count(items)}`;
export const programLabel = (program: number): string => `Program ${program}`;
export const groupCopyTitle = (group: string): string => `The copy of the bank's file that ${group} loads in its place`;
export const WAVE_SOUNDS_HINT = "The wave sounds that play it, by the first note of their entry";
export const WAVE_GONE = "The wave isn't in the archive anymore. Select another.";

export const WAVE_UNREADABLE = "The wave can't be read.";
export const NO_SAMPLES = "The wave has no samples.";
export const SELECT_WAVE = "Select a wave to see its details.";

export const UNUSED_WAVE = "No instrument or sound plays this wave";

export const waveSoundData = "the wave sound data of";

export const waveVelocityRange = (keys: string, soft: number, loud: number): string =>
  `${keys}, velocities ${soft}–${loud}`;
