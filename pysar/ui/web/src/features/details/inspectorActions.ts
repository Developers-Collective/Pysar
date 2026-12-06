// Choose the actions specific to a sound's kind for the Details header.
// Actions shared by every sound, such as Export, belong to the toolbar.

import { REPLACE_SUB, REPLACE_WAVES, replaceTitle } from "../soundActions/actionWords";
import { sequenceReplacementTitle } from "./detailsWords";

export type InspectorVerb = "editor" | "replace" | "waves" | "add";

/** Facts about a sound that decide which verbs its Details header shows. */
export interface VerbContext {
  /** SEQ, WAVE or STRM. */
  kind: string;

  /** Whether the archive cannot be edited. */
  readOnly?: boolean;

  /** The archive's sound library, like "Alto". */
  family?: string;

  /**
   * For a sequence: whether its code opens in the editor. undefined while its
   * details load.
   */
  editor?: boolean;

  /**
   * The sound is a single sound file opened on its own. It offers Add to
   * archive.
   */
  file?: boolean;
}

/**
 * The verbs for a sound, most used first. Playback uses the row's play button
 * and Details' transport. Export belongs to the toolbar for every sound.
 *
 * A sequence offers Open in editor and Replace notes. A sequence of an
 * archive also offers Replace waves for the waves its banks play. Streams
 * and waves offer Replace audio. An archive that can't be edited offers no
 * Replace. A Switch recording (an Alto stream) has no Replace verb either.
 * Its recording editor replaces the audio and picks the codec. A single
 * sound file also offers Add to archive.
 */
export function inspectorVerbs({ kind, readOnly = false, family, editor, file = false }: VerbContext): InspectorVerb[] {
  const add = file ? ["add" as const] : [];
  if (kind === "SEQ") {
    const replaces = readOnly ? [] : file ? ["replace" as const] : ["replace" as const, "waves" as const];

    return [...(editor !== false ? ["editor" as const] : []), ...replaces, ...add];
  }
  const replaces = !readOnly && !(kind === "STRM" && family === "Alto");
  return [...(replaces ? ["replace" as const] : []), ...add];
}

/** A verb's button label, like "Open in editor". type is SEQ, WAVE or STRM. */
export function verbTitle(verb: InspectorVerb, type: string): string {
  if (verb === "editor") {
    return "Open in editor";
  }

  if (verb === "replace") {
    return replaceTitle(type);
  }

  if (verb === "waves") {
    return REPLACE_WAVES;
  }

  return "Add to archive…";
}

/**
 * The tooltip of a Replace button, like "Keeps its name and ID.". A sequence's
 * tooltip names the files it takes first: "From a MIDI, MML or sequence file.
 * Keeps its name and ID."
 */
export const replaceHint = (type: string): string =>
  type === "SEQ" ? sequenceReplacementTitle(REPLACE_SUB) : `${REPLACE_SUB}.`;
