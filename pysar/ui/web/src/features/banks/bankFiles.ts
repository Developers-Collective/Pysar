// The bank's files: exporting the bank or some of its programs, and importing
// the instruments of a SoundFont or DLS file into it. Each call asks the
// user for the file and returns the toast that says how it went. A cancelled
// call returns null.

import type { BankRow } from "../../../shared/banks";
import { inlineError } from "../../ui/notify/ErrorDetails";
import type { Toast } from "../../ui/notify/Toasts";
import { exportBank, exportBankPrograms, importSoundFont } from "./bankHost";
import {
  exportFailed,
  INSTRUMENTS_IMPORTED,
  importFailed,
  NO_INSTRUMENT_CHANGES,
  programsNamed,
  savedFiles,
} from "./banksWords";
import { notedToast } from "./bankToasts";

const saved = (paths: string[]): Toast => ({ text: savedFiles(paths) });

/** Save the bank as a file where the user picks. */
export async function exportBankFile(archiveId: string, row: BankRow): Promise<Toast | null> {
  try {
    const result = await exportBank(archiveId, row.index);
    if (result === null) {
      return null;
    }

    return "error" in result ? { text: exportFailed(row.name, result.error), error: true } : saved(result.paths);
  } catch (reason) {
    const { message, details } = inlineError(reason);
    return { text: exportFailed(row.name, message), details, error: true };
  }
}

/**
 * Save programs of the bank at bankIndex as DLS, SF2 or the platform's bank
 * file. The toast names the saved files.
 */
export async function exportProgramFiles(
  archiveId: string,
  bankIndex: number,
  programs: number[],
): Promise<Toast | null> {
  const what = programsNamed(programs);
  try {
    const result = await exportBankPrograms(archiveId, bankIndex, programs);
    if (result === null) {
      return null;
    }

    if ("error" in result) {
      return { text: exportFailed(what, result.error), details: inlineError(result).details, error: true };
    }

    return saved(result.paths);
  } catch (reason) {
    const { message, details } = inlineError(reason);
    return { text: exportFailed(what, message), details, error: true };
  }
}

/**
 * Import the instruments of a SoundFont or DLS file that the user picks.
 * What plays differently in the bank is behind the toast's Details.
 */
export async function importInstrumentsFile(archiveId: string, row: BankRow): Promise<Toast | null> {
  try {
    const result = await importSoundFont(archiveId, row.index);
    if (result === null) {
      return null;
    }

    if ("error" in result) {
      return { text: result.error, details: inlineError(result).details, error: true };
    }

    return notedToast(result.changed ? INSTRUMENTS_IMPORTED : NO_INSTRUMENT_CHANGES, result.warnings);
  } catch (reason) {
    const { message, details } = inlineError(reason);
    return { text: importFailed(message), details, error: true };
  }
}
