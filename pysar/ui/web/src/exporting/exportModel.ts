import type { ExistingFiles, ExportKind, ExportKindChoices, SoundExportChoices, SoundExportOptions, SoundExportProgress,
  SoundExportResult } from "../../shared/exporting";

// The export sheet's choices and wording, apart from React so the tests can load them.

export const MOST_LOOPS = 16;
export const MOST_FADE = 60;

const KIND_WORDS: Record<ExportKind, [string, string]> = {
  SEQ: ["sequence", "sequences"],
  WAVE: ["wave sound", "wave sounds"],
  STRM: ["stream", "streams"],
};

/** What the sheet lets the user change */
export interface ExportChoices {
  formats: Partial<Record<ExportKind, string>>;
  loops: number;
  fade: number;
  quality: SoundExportOptions["quality"];
  split: boolean;
  /** The destination, null until one is known */
  folder: string | null;
}

/** "3 streams", "1 sequence" */
export function kindCount(kind: ExportKind, count: number): string {
  const [one, many] = KIND_WORDS[kind];
  return `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
}

/** Like "2 sequences, 3 streams" */
export function kindsSummary(kinds: readonly ExportKindChoices[]): string {
  return kinds.map(kind => kindCount(kind.kind, kind.count)).join(", ");
}

/** "Streams", the heading of a kind's format row */
export function kindHeading(kind: ExportKind): string {
  const many = KIND_WORDS[kind][1];
  return many.charAt(0).toUpperCase() + many.slice(1);
}

/** "Export STRM_BGM" for one sound, else "Export 6 sounds" */
export function sheetTitle(choices: SoundExportChoices | null, requested: number): string {
  if (choices?.count === 1 && choices.name) return `Export ${choices.name}`;
  const count = choices?.count ?? requested;
  return `Export ${count.toLocaleString("en-US")} ${count === 1 ? "sound" : "sounds"}`;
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

/** Whether any chosen format renders audio, so loops, fade and quality apply */
export function rendersAudio(choices: SoundExportChoices, chosen: ExportChoices): boolean {
  return choices.kinds.some(kind => kind.formats.find(format => format.value === chosen.formats[kind.kind])?.renders);
}

/** Whether a sound of several tracks exports to a format that can split them */
export function offersSplit(choices: SoundExportChoices, chosen: ExportChoices): boolean {
  return choices.kinds.some(kind => kind.multitrack
    && kind.formats.find(format => format.value === chosen.formats[kind.kind])?.splits);
}

/** A whole number of loops from what was typed. Empty or invalid keeps fallback. */
export function parseLoops(text: string, fallback: number): number {
  const value = Number.parseInt(text, 10);
  return Number.isFinite(value) ? Math.min(MOST_LOOPS, Math.max(1, value)) : fallback;
}

/** Seconds of fade-out from what was typed, to a tenth */
export function parseFade(text: string, fallback: number): number {
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(Math.min(MOST_FADE, Math.max(0, value)) * 10) / 10 : fallback;
}

/** A folder's own name from its path, on any system */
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

/** The sheet asks about files already in the folder first. Its answer comes as existing. */
export function exportOptions(chosen: ExportChoices, token: string, existing: ExistingFiles = "ask"): SoundExportOptions {
  return { formats: chosen.formats, loops: chosen.loops, fade: chosen.fade, quality: chosen.quality, split: chosen.split,
    existing, token };
}

/** "Exporting 3 of 6…" */
export function progressText(progress: SoundExportProgress | null): string {
  if (!progress) return "Exporting…";
  const done = Math.min(progress.done + 1, progress.total);
  return `Exporting ${done.toLocaleString("en-US")} of ${progress.total.toLocaleString("en-US")}…`;
}

/** Done share of the bar, 0 to 1. It never goes back below shown. A finished sound's count can come before the
    shares of the others still rendering. */
export function progressShare(progress: SoundExportProgress | null, shown = 0): number {
  if (!progress || !progress.total) return shown;
  return Math.max(shown, Math.min(1, (progress.done + progress.share) / progress.total));
}

/** "2 files already exist", or the one name. Split sounds' folders make them items. */
export function conflictsText(names: readonly string[]): string {
  const [first] = names;
  if (names.length === 1 && first) return `${first} already exists.`;
  const noun = names.every(name => /\.[^.]+$/.test(name)) ? "files" : "items";
  return `${names.length.toLocaleString("en-US")} ${noun} already exist.`;
}

type Done = Extract<SoundExportResult, { status: "done" }>;

/** "Exported 6 sounds", "Exported 4 of 6 sounds" or "Couldn't export the sounds". A split sound with a track
    that failed isn't exported. */
export function resultTitle(result: Done): string {
  const failed = new Set(result.failures.map(each => each.soundId));
  const wrote = new Set(result.written.map(each => each.soundId));
  const written = [...wrote].filter(soundId => !failed.has(soundId)).length;
  const total = new Set([...wrote, ...failed]).size;
  if (!written) return total === 1 ? "Couldn't export the sound" : "Couldn't export the sounds";
  const noun = total === 1 ? "sound" : "sounds";
  if (written === total) return `Exported ${written.toLocaleString("en-US")} ${noun}`;
  return `Exported ${written.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${noun}`;
}

/** What the opener hears: whether any file was written */
export function wroteFiles(result: SoundExportResult | null): boolean {
  return result?.status === "done" && result.written.length > 0;
}
