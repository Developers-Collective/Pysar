import type { UndoPoint } from "./listEdits";
import type { WaveEntrySettings } from "./soundSettings";

/** WSD file IDs refer to the archive's file table at editRevision. */
export interface WaveSoundDataList {
  editRevision: number;
  supported: boolean;
  editable: boolean;
  manageFiles: boolean;
  extension: string;
  files: WaveSoundDataFile[];
  players: { id: number; name: string }[];
  groups: { id: number; name: string }[];
}

/** A WSD file, including unreadable or empty files. */
export interface WaveSoundDataFile {
  id: number;
  entries: number | null;
  version?: string;
  error: string | null;
}

/** A wave location in the owning sound archive. */
export interface EntryWave {
  archive: number;
  index: number;
}

/** One WSD entry and the sounds sharing its playback settings. */
export interface WaveSoundDataEntry {
  index: number;
  users: { id: number; name: string }[];
  wave: EntryWave | null;
  settings: WaveEntrySettings | null;
  canBind: boolean;
  error: string | null;
}

/** Entries and editable fields of the selected WSD file. */
export interface WaveSoundDataDetail {
  id: number;
  editRevision: number;
  entries: WaveSoundDataEntry[];
  stored: (keyof WaveEntrySettings)[];
  deleteReason: string | null;
}

export type EntryPatch = Partial<WaveEntrySettings> & { wave?: EntryWave };

/** One atomic WSD mutation against a previously inspected revision. */
export type WaveSoundDataEdit =
  | { action: "create" }
  | { action: "delete"; file: number }
  | { action: "add"; file: number; wave: EntryWave }
  | { action: "duplicate" | "remove"; file: number; entry: number }
  | {
      action: "update";
      file: number;
      entry: number;
      patch: EntryPatch;
    }
  | {
      action: "sound";
      file: number;
      entry: number;
      name: string;
      player: number;
      group: number | null;
    };

/** Mutation outcome with a new selection and optional Undo point. */
export interface WaveSoundDataResult {
  changed?: boolean;
  error?: string;
  details?: string;
  editRevision?: number;
  file?: number | null;
  entry?: number | null;
  message?: string;
  undo?: UndoPoint;
}
