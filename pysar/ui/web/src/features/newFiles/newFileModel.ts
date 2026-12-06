// What the New stream file, New wave file and New archive sheets offer and
// ask for: each console's format with its encodings, the audio file as the
// host read it and the request that makes the file.

import type { LoopChoice, LoopEdit } from "../replacing/replaceTypes";
import { tooManyChannels } from "./newFileWords";

/** The kind of file that a New sheet makes from an audio file. */
export type NewFileKind = "stream" | "wave";

/** What a New sheet makes: a stream file, a wave file or an empty archive. */
export type NewKind = NewFileKind | "archive";

/**
 * One of a console's file formats and the encodings it takes. A console can
 * have several, like the Switch with BFSTM, OPUS and BWAV. They follow each
 * other in the host's list, the console's usual one first.
 */
export interface FileFormatChoice {
  /** Format identifier sent to the host, like "wiiu". */
  value: string;
  console: string;

  /** File format name, like "BFSTM". */
  format: string;

  /** The new file's extension, like ".bfstm". */
  extension: string;

  /** Supported encodings with the default first. */
  encodings: { value: string; label: string }[];

  /** How many channels a file of the format holds at most. null for any. */
  channels: number | null;
}

/** The formats that New stream file or New wave file offers. */
export interface NewFileChoices {
  formats: FileFormatChoice[];

  /**
   * The session that plays the audio file with the loop set in the sheet.
   * The file is in no archive yet, so no tab plays it.
   */
  previewSession: string;
}

/**
 * Source audio metadata returned by the host. error explains why the source
 * cannot be used. details contains technical text for the Details disclosure.
 */
export interface NewFileAudio {
  path: string;
  fileName: string;
  error?: string;
  details?: string;
  channels?: number;
  sampleRate?: number;
  duration?: number;

  /** Whether the source audio has loop points. */
  loop?: boolean;

  /** The loop that the sheet's loop fields start with. */
  loopEdit?: LoopEdit;
}

/** The audio file, the format and the loop of a new stream or wave file. */
export interface NewFileRequest {
  kind: NewFileKind;
  path: string;
  format: string;

  /** One of the format's encodings. null takes its usual one. */
  encoding: string | null;
  loop: LoopChoice;
}

/** A console that New archive makes an archive for, like the Wii's BRSAR. */
export interface ArchiveFormatChoice {
  value: string;
  console: string;
  format: string;
}

/**
 * Replace the audio file's extension with the new format's extension. For
 * example, song.wav becomes song.bfstm.
 */
export function newFileName(fileName: string, format: Pick<FileFormatChoice, "extension">): string {
  const dot = fileName.lastIndexOf(".");

  return `${dot > 0 ? fileName.slice(0, dot) : fileName}${format.extension}`;
}

/** The consoles of a list of formats, each once and in the list's order. */
export function consolesOf(formats: readonly Pick<FileFormatChoice, "console">[]): string[] {
  return [...new Set(formats.map(each => each.console))];
}

/** The formats of one console, its usual one first. */
export function formatsOf<T extends Pick<FileFormatChoice, "console">>(formats: readonly T[], console: string): T[] {
  return formats.filter(each => each.console === console);
}

/**
 * Why a format can't hold the audio file, like "six.wav has 6 channels.
 * OPUS files take at most 2.". null when it can, and while either is
 * unknown.
 */
export function channelProblem(
  format: Pick<FileFormatChoice, "format" | "channels"> | null,
  audio: Pick<NewFileAudio, "fileName" | "channels"> | null,
): string | null {
  const most = format?.channels ?? null;
  const has = audio?.channels ?? null;
  if (!format || !audio || most === null || has === null || has <= most) {
    return null;
  }

  return tooManyChannels(audio.fileName, has, format.format, most);
}

/**
 * Return the picked encoding if the format supports it. Otherwise return the
 * format's first encoding, or null if no encoding is available.
 */
export function shownEncoding(format: FileFormatChoice | null, picked: string | null): string | null {
  const taken = format?.encodings.find(each => each.value === picked);

  return taken?.value ?? format?.encodings[0]?.value ?? null;
}
