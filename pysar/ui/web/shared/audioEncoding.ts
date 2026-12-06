import type { UndoPoint } from "./listEdits";

/** An audio file selected through its sound or its wave archive. */
export type EncodingSource = { soundId: number } | { waveArchive: number; waveIndex: number };

/** Encodings accepted by this file's container and game. */
export interface EncodingOptions {
  /** Current display label, such as "PCM16", or "" if unsupported. */
  current: string;
  editRevision: number;
  choices: { value: string; label: string }[];
}

/** One undoable audio encoding change, or a refusal. */
export interface EncodingResult {
  changed?: boolean;
  message?: string;
  undo?: UndoPoint;
  error?: string;
  details?: string;
}
