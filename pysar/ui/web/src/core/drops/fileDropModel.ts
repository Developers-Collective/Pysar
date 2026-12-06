/** Pointer position in client CSS px. */
export interface FilePoint {
  x: number;
  y: number;
}

/**
 * The drop event property that gui_lib reads. Keep in sync with DROP_TARGET
 * in gui_lib/platforms/pywebview_backend.py.
 */
export const DROP_TARGET = "guiDropTarget";

/** Event carrying the paths accepted by a registered drop target. */
export const FILES_DROPPED = "window.filesDropped";

/** Host method that returns the names of files being dragged in. */
export const DRAGGED_FILES = "window.draggedFiles";

// MIME types reported by the supported systems for these file extensions.
// Formats unknown to the system have no MIME type.
const MIME_TYPES: Readonly<Record<string, readonly string[]>> = {
  ".wav": ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
  ".aif": ["audio/aiff", "audio/x-aiff"],
  ".aiff": ["audio/aiff", "audio/x-aiff"],
  ".mid": ["audio/midi", "audio/x-midi", "audio/mid"],
  ".midi": ["audio/midi", "audio/x-midi", "audio/mid"],
  ".sf2": ["audio/x-soundfont", "audio/x-sf2", "application/x-soundfont"],
  ".dls": ["audio/dls", "audio/x-dls"],
  ".flac": ["audio/flac", "audio/x-flac"],
  ".ogg": ["audio/ogg", "application/ogg"],
  ".mp3": ["audio/mpeg", "audio/mp3"],
};

// Types that say nothing about the file. Such a file may still be a sound.
const UNTYPED = new Set(["", "application/octet-stream"]);

/** Match a file name or path against lowercase extensions with leading dots. */
export function takesName(name: string, extensions: readonly string[]): boolean {
  const lower = name.toLowerCase();
  return extensions.some(extension => lower.endsWith(extension));
}

function knownType(type: string, extensions: readonly string[]): boolean {
  return extensions.some(extension => MIME_TYPES[extension]?.includes(type));
}

/**
 * Return whether a drag may carry files with one of the extensions. types are
 * the dragged files' MIME types, or null when the browser hides them.
 */
export function mayTake(types: readonly string[] | null, extensions: readonly string[]): boolean {
  if (extensions.length === 0) {
    return false;
  }

  if (!types || types.length === 0) {
    return true;
  }

  return types.some(type => UNTYPED.has(type) || knownType(type, extensions));
}

/**
 * How sure Pysar is that a target takes a drag. "maybe" means that only the
 * file names could tell, and the host hasn't sent them. null means the target
 * doesn't take the drag.
 */
export type Fit = "sure" | "maybe" | null;

/**
 * Rate how a drag fits a target's extensions. names are the dragged files'
 * names, or null when the host doesn't know them. types are as for mayTake().
 */
export function fit(
  names: readonly string[] | null,
  types: readonly string[] | null,
  extensions: readonly string[],
): Fit {
  if (names) {
    return names.some(name => takesName(name, extensions)) ? "sure" : null;
  }

  if (!mayTake(types, extensions)) {
    return null;
  }

  const typed = types?.some(type => knownType(type, extensions)) ?? false;

  return typed ? "sure" : "maybe";
}

/** A registered target. useFileDrop keeps its fields current. */
export interface DropTarget {
  extensions: readonly string[];
  disabled: boolean;

  /**
   * Called with the dropped paths that have the target's extensions. others
   * are the drop's other paths. Nothing opens those unless the target does.
   */
  onDrop: (paths: string[], point: FilePoint, others: string[]) => void;

  /**
   * Show the drag at point. A null point means the drag left. certain is as
   * in FileDrop.
   */
  show: (point: FilePoint | null, certain: boolean) => void;
}

/** Parent link used to find an enclosing drop target. */
export interface DropNode {
  readonly parentElement: DropNode | null;
}
