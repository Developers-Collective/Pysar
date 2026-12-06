// Classify dropped files and format the drop overlay and batch form. Name
// checks cover the batch itself. The host checks names against the archive.

import { isAudioExtension } from "../../core/audioFiles";
import { fileName as fileNameOf, plural } from "../../core/wording/words";
import { addedAfter, addedSounds, DROP_ADD_OR_OPEN, dropAddTitle, duplicateSound } from "./createWords";
import type { NewSoundKind } from "./newSoundModel";

/**
 * Map accepted file extensions to the sound kinds they create. The host
 * supplies this map for the current archive.
 */
export type SoundExtensions = Readonly<Record<string, NewSoundKind>>;

// The extensions of sequence and stream files in every family. fitsKind() uses
// them to tell which kinds a file can make. Keep them in sync with fits() in
// the host's creating.py. The list of audio files comes from the host. Audio
// files include WAV and every platform's wave formats.
const SEQUENCE_FILES = new Set([".mid", ".midi", ".mml", ".sseq", ".brseq", ".bcseq", ".bfseq", ".bms"]);
const STREAM_FILES = new Set([".strm", ".brstm", ".bcstm", ".bfstm", ".afc", ".ast", ".bwav"]);

/** Plural kind labels for the batch form's Set up like rows. */
export const KIND_PLURALS: Record<NewSoundKind, string> = {
  stream: "Streams",
  wave: "Wave sounds",
  sequence: "Sequences",
};

/**
 * The extension of a path in lowercase with the dot, like ".wav". "" without
 * one.
 */
export function extensionOf(path: string): string {
  return (
    fileNameOf(path)
      .match(/\.[^.]+$/)?.[0]
      ?.toLowerCase() ?? ""
  );
}

/**
 * Whether a file can make a sound of a kind, judged by its extension. A file
 * with an unknown extension fits every kind. The host then decides by reading
 * the file.
 */
export function fitsKind(path: string, kind: NewSoundKind): boolean {
  const extension = extensionOf(path);
  if (kind === "sequence") {
    return SEQUENCE_FILES.has(extension) || !(isAudioExtension(extension) || STREAM_FILES.has(extension));
  }

  if (STREAM_FILES.has(extension)) {
    return kind === "stream";
  }

  return !SEQUENCE_FILES.has(extension);
}

/**
 * The kind that a file's row in the batch form can switch to, or null. An
 * audio file switches between stream and wave sound. Other files keep their
 * kind.
 */
export function otherKind(path: string, kind: NewSoundKind): NewSoundKind | null {
  if (!isAudioExtension(extensionOf(path))) {
    return null;
  }

  return kind === "stream" ? "wave" : kind === "wave" ? "stream" : null;
}

/**
 * Split a drop into files the archive accepts as sounds and files to open in
 * separate tabs.
 */
export function sortDropped(
  paths: readonly string[],
  extensions: SoundExtensions,
): { sounds: string[]; others: string[] } {
  const sounds = paths.filter(path => extensionOf(path) in extensions);
  return { sounds, others: paths.filter(path => !(extensionOf(path) in extensions)) };
}

/**
 * What the overlay says while files are dragged over a window with an archive
 * open, like "Drop to add 2 sounds to revo_kart.brsar".
 *
 * names holds the dragged files' names. Pass null when the host can't know the
 * names before the drop. title is the active archive's title, like
 * "revo_kart.brsar".
 */
export function dropText(names: readonly string[] | null, extensions: SoundExtensions, title: string): string {
  if (!names) {
    return DROP_ADD_OR_OPEN;
  }

  const { sounds, others } = sortDropped(names, extensions);
  if (sounds.length === 0) {
    return "Drop to open";
  }

  // The others are archives or sound files of other consoles. Both open in
  // tabs.
  if (others.length > 0) {
    return `Add ${plural(sounds.length, "sound")} and open ${plural(others.length, "file")}`;
  }

  const [only] = sounds;
  return dropAddTitle(only && sounds.length === 1 ? fileNameOf(only) : plural(sounds.length, "sound"), title);
}

/**
 * A sound name from a file name, like MY_SONG for my song.wav. creating.py
 * suggested_name() does the same.
 */
export function suggestedName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]*$/, "");
  return stem
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * A problem for each name that a batch has more than once, like "STRM_A is in
 * the list more than once.", and null for the other names. The host checks the
 * names against the archive.
 *
 * Stream files are named after their sounds, so names that differ only in case
 * count as the same.
 */
export function repeatedNames(names: readonly string[]): (string | null)[] {
  const seen = new Map<string, number>();
  for (const name of names) {
    seen.set(name.toUpperCase(), (seen.get(name.toUpperCase()) ?? 0) + 1);
  }
  return names.map(name => (name && (seen.get(name.toUpperCase()) ?? 0) > 1 ? duplicateSound(name) : null));
}

/**
 * The batch form's consequence line with the new sounds' ID range and what
 * they follow in the archive. Return null when count is 0.
 */
export function batchConsequence(nextId: number, after: string | null, count: number): string | null {
  if (count === 0) {
    return null;
  }

  const ids = count === 1 ? `Becomes #${nextId}` : `Become #${nextId}–#${nextId + count - 1}`;
  return after ? addedAfter(ids, after) : `${ids}.`;
}

/**
 * The toast after adding, like "Added #6781 SE_JUMP.". Several sounds show
 * their count and ID range instead of their names.
 */
export function addedText(sounds: readonly { soundId: number; name: string }[]): string {
  const [only] = sounds;
  if (only && sounds.length === 1) {
    return `Added #${only.soundId} ${only.name}.`;
  }

  const ids = sounds.map(sound => sound.soundId);
  return addedSounds(sounds.length, Math.min(...ids), Math.max(...ids));
}

/**
 * The label of the batch form's Add button, like "Add 3 sounds". While the host
 * adds the sounds, pass progress to show the current count and an ellipsis.
 */
export function addButtonText(count: number, progress: { done: number; total: number } | null): string {
  if (progress) {
    return `Adding ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`;
  }

  if (count < 2) {
    return count === 1 ? "Add sound" : "Add sounds";
  }

  return `Add ${plural(count, "sound")}`;
}
