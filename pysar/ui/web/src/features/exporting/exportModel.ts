// Choices, validation and progress formatting for the export sheet. Convert
// the selected formats and options into requests for the host.

import type {
  ExistingFiles,
  ExportKind,
  ExportKindChoices,
  SoundExportChoices,
  SoundExportOptions,
  SoundExportProgress,
  SoundExportResult,
} from "../../../shared/exporting";
import { count, plural } from "../../core/wording/words";

export const MOST_LOOPS = 16;
export const MOST_FADE = 60;

const KIND_WORDS: Record<ExportKind, [string, string]> = {
  SEQ: ["sequence", "sequences"],
  WAVE: ["wave sound", "wave sounds"],
  STRM: ["stream", "streams"],
};

/** Export settings chosen in the sheet. Fade duration is in seconds. */
export interface ExportChoices {
  formats: Partial<Record<ExportKind, string>>;
  loops: number;
  fade: number;
  quality: SoundExportOptions["quality"];
  split: boolean;

  /** Destination folder path. null means none has been selected. */
  folder: string | null;
}

/** Format a count by sound kind, like "3 streams" or "1 sequence". */
export function kindCount(kind: ExportKind, count: number): string {
  const [one, many] = KIND_WORDS[kind];
  return plural(count, one, many);
}

/** Summarize exported kinds, like "2 sequences, 3 streams and 1 wave sound". */
export function kindsSummary(kinds: readonly ExportKindChoices[]): string {
  const counts = kinds.map(kind => kindCount(kind.kind, kind.count));
  if (counts.length < 2) {
    return counts.join("");
  }

  return `${counts.slice(0, -1).join(", ")} and ${counts.at(-1)}`;
}

/** Format a kind's format-row heading, like "Streams". */
export function kindHeading(kind: ExportKind): string {
  const many = KIND_WORDS[kind][1];
  return many.charAt(0).toUpperCase() + many.slice(1);
}

/**
 * "Export STRM_BGM" for one sound, else "Export 6 sounds". Until the host's
 * choices arrive, the title counts requested.
 */
export function sheetTitle(choices: SoundExportChoices | null, requested: number): string {
  if (choices?.count === 1 && choices.name) {
    return `Export ${choices.name}`;
  }

  const count = choices?.count ?? requested;
  return `Export ${plural(count, "sound")}`;
}

/** The sheet's starting choices. A given folder wins over the last one. */
export function initialChoices(choices: SoundExportChoices, folder?: string): ExportChoices {
  const { defaults } = choices;
  return {
    formats: { ...defaults.formats },
    loops: defaults.loops,
    fade: defaults.fade,
    quality: defaults.quality,
    split: defaults.split,
    folder: folder ?? choices.folder,
  };
}

/** Check whether any chosen format uses audio rendering options. */
export function rendersAudio(choices: SoundExportChoices, chosen: ExportChoices): boolean {
  return choices.kinds.some(kind => kind.formats.find(format => format.value === chosen.formats[kind.kind])?.renders);
}

/** Check whether a selected format can split the exported sound's tracks. */
export function offersSplit(choices: SoundExportChoices, chosen: ExportChoices): boolean {
  return choices.kinds.some(
    kind => kind.multitrack && kind.formats.find(format => format.value === chosen.formats[kind.kind])?.splits,
  );
}

/**
 * A whole number of loops from what was typed, from 1 to MOST_LOOPS. Text
 * that isn't a number returns fallback.
 */
export function parseLoops(text: string, fallback: number): number {
  const value = Number.parseInt(text, 10);
  return Number.isFinite(value) ? Math.min(MOST_LOOPS, Math.max(1, value)) : fallback;
}

/** Parse fade seconds to a tenth from 0 to 60. Invalid text gives fallback. */
export function parseFade(text: string, fallback: number): number {
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(Math.min(MOST_FADE, Math.max(0, value)) * 10) / 10 : fallback;
}

/** Return a folder's name from a path using either slash convention. */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** The folder a path is in, on any system. "" at the top. */
export function parentPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return cut > 0 ? trimmed.slice(0, cut) : "";
}

/**
 * The options desktop.startSoundExport takes, from the sheet's choices.
 *
 * Leave out existing on the first try. The host then reports the files that
 * already exist in the folder, and the sheet asks the user about them. When
 * the sheet starts the export again, pass the answer as existing: "replace"
 * or "number".
 */
export function exportOptions(
  chosen: ExportChoices,
  token: string,
  existing: ExistingFiles = "ask",
): SoundExportOptions {
  return {
    formats: chosen.formats,
    loops: chosen.loops,
    fade: chosen.fade,
    quality: chosen.quality,
    split: chosen.split,
    existing,
    token,
  };
}

/** Format export progress with an ellipsis and counts once it starts. */
export function progressText(progress: SoundExportProgress | null): string {
  if (!progress) {
    return "Exporting…";
  }

  const done = Math.min(progress.done + 1, progress.total);
  return `Exporting ${count(done)} of ${count(progress.total)}…`;
}

/**
 * How much of the progress bar is filled, from 0 to 1.
 *
 * The result never drops below shown, the share the bar shows now. The host
 * can count a finished sound before the sounds still rendering report their
 * shares. Without shown the bar would then jump back.
 */
export function progressShare(progress: SoundExportProgress | null, shown = 0): number {
  if (!progress || !progress.total) {
    return shown;
  }

  return Math.max(shown, Math.min(1, (progress.done + progress.share) / progress.total));
}

/**
 * The line about names already in the folder, like "A.wav already exists."
 * or "2 files already exist.".
 *
 * A split sound exports to a folder of its own. When names holds such a
 * folder, the line counts "items" instead of "files".
 */
export function conflictsText(names: readonly string[]): string {
  const [first] = names;
  if (names.length === 1 && first) {
    return `${first} already exists.`;
  }

  const noun = names.every(name => /\.[^.]+$/.test(name)) ? "files" : "items";
  return `${count(names.length)} ${noun} already exist.`;
}

type Done = Extract<SoundExportResult, { status: "done" }>;

/**
 * "Exported 6 sounds", "Exported 4 of 6 sounds" or "Couldn't export the
 * sounds". A split sound counts as exported only when none of its tracks
 * failed.
 *
 * Banks that went out with MIDI files are counted too, like "Exported 2
 * sounds and 1 bank".
 */
export function resultTitle(result: Done): string {
  const failed = new Set(result.failures.map(each => each.soundId));
  const wrote = new Set(result.written.map(each => each.soundId));
  const written = [...wrote].filter(soundId => !failed.has(soundId)).length;
  const total = new Set([...wrote, ...failed]).size;
  if (!written) {
    return total === 1 ? "Couldn't export the sound" : "Couldn't export the sounds";
  }

  if (written === total) {
    const banks = result.banks ? ` and ${plural(result.banks, "bank")}` : "";

    return `Exported ${plural(written, "sound")}${banks}`;
  }

  return `Exported ${count(written)} of ${plural(total, "sound")}`;
}

/** Check whether the export finished and wrote at least one file. */
export function wroteFiles(result: SoundExportResult | null): boolean {
  return result?.status === "done" && result.written.length > 0;
}
