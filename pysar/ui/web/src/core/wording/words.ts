import type { SoundFile } from "../../../shared/archives";
import type { MissingFileKind } from "../../../shared/playback";
import { currentPlatform, type Platform } from "../commands/commandTable";

/** Format a number with the page's separators, like "6,775". */
export const count = (value: number): string => value.toLocaleString("en-US");

/**
 * Format a count with its noun, like "1 sound" or "6,775 sounds". Pass many
 * when the plural isn't one plus "s".
 */
export const plural = (value: number, one: string, many = `${one}s`): string =>
  `${count(value)} ${value === 1 ? one : many}`;

/**
 * Join words into a list like "a, b and c". One word stays as it is, and no
 * words give "".
 */
export const andList = (words: readonly string[]): string =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/**
 * The space between facts on one line of text that no layout can separate,
 * like a line that ellipsizes. It's an em space, so the facts need no
 * punctuation.
 */
export const FACT_GAP = "\u2003";

/** Choose the noun for a count, like "sound" for 1 and "sounds" otherwise. */
export const noun = (value: number, one: string, many = `${one}s`): string => (value === 1 ? one : many);

/** Format a sound's ID and name, like "#117 STRM_N_CIRCUIT1_N". */
export const soundLabel = (soundId: number, name: string): string => `#${soundId} ${name}`;

/**
 * Return the file name at the end of a path, like "revo_kart.brsar". Both /
 * and \ count as separators.
 */
export const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;

/**
 * Return a file's extension in capitals, like "BRSAR" for revo_kart.brsar,
 * or "" for a file without one.
 */
export function formatName(path: string): string {
  const found = /\.([A-Za-z0-9]+)$/.exec(fileName(path));
  return found ? found[1]!.toUpperCase() : "";
}

/**
 * The kinds of file a sound can play from: a single file's kind
 * (SoundFile.kind) or a missing file's (MissingFileKind).
 */
export type FileKind = SoundFile["kind"] | MissingFileKind;

const FILE_KINDS: Record<FileKind, string> = {
  STRM: "stream file",
  stream: "stream file",
  WARC: "wave archive",
  waveArchive: "wave archive",
  BANK: "bank file",
  bank: "bank file",
  SEQ: "sequence file",
  sequence: "sequence file",
  WSD: "wave sound file",
  waveSound: "wave sound file",
  WAVE: "wave file",
  file: "file",
};

/**
 * Return the name of a kind of file, like "stream file". A value other than 1
 * gives the plural, like "stream files".
 */
export function fileKind(kind: FileKind, value = 1): string {
  const one = FILE_KINDS[kind] ?? "file";
  return noun(value, one);
}

/** Format a file count, like "111 stream files" or "1 wave archive". */
export const countedFiles = (kind: FileKind, value: number): string => `${count(value)} ${fileKind(kind, value)}`;

/**
 * Describe a single sound file by its format and kind, like "BFSTM stream
 * file". A WAV file is no console's stream file, so it's "WAV file".
 */
export const soundFileName = (format: string, kind: FileKind): string =>
  format === "WAV" ? "WAV file" : `${format} ${fileKind(kind)}`;

/**
 * The noun that a sentence uses for each kind tag of the sound list, like
 * "stream" for STRM.
 */
export const SOUND_KINDS: Readonly<Record<string, string>> = {
  SEQ: "sequence",
  WAVE: "wave",
  STRM: "stream",
  STREAM: "stream",
  AAC: "stream",
};

/**
 * The consoles as the page names them. The host labels each archive with one
 * of these names (ArchiveSummary.platform).
 */
export const CONSOLES = ["DS", "GameCube", "Wii", "3DS", "Wii U", "Switch", "Switch 2"] as const;

/** Format a console badge's description, like "Wii U sound archive". */
export function consoleArchive(platform: string): string {
  if (platform === "Switch / Switch 2") {
    return "Switch or Switch 2 sound file. The two share a format.";
  }

  return `${platform} sound archive`;
}

/**
 * Return the name of the command that shows a file in the system's file
 * manager: "Reveal in Finder" on macOS, "Show in Explorer" on Windows and
 * "Open containing folder" on Linux.
 */
export function revealLabel(platform: Platform = currentPlatform()): string {
  if (platform === "mac") {
    return "Reveal in Finder";
  }

  return platform === "windows" ? "Show in Explorer" : "Open containing folder";
}
