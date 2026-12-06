// Wording of the New stream file, New wave file and New archive sheets.

import type { NewFileKind } from "./newFileModel";

interface FileWords {
  title: string;

  /** The heading over the console and the encoding. */
  heading: string;
  make: string;
}

export const FILE_WORDS: Record<NewFileKind, FileWords> = {
  stream: { title: "New stream file", heading: "Stream file", make: "Make stream file" },
  wave: { title: "New wave file", heading: "Wave file", make: "Make wave file" },
};

export const NO_AUDIO_CHOSEN = "No audio file chosen";
export const NEW_ARCHIVE = "New archive";
export const MAKE_ARCHIVE = "Make archive";

/** Explain why a format offers only one encoding. */
export const onlyEncoding = (format: string): string => `The only one ${format} files take`;

/** Say that an audio file has more channels than a format holds. */
export const tooManyChannels = (fileName: string, channels: number, format: string, most: number): string =>
  `${fileName} has ${channels} channels. ${format} files take at most ${most}.`;
